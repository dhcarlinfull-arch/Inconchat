import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface DBContext {
  db: Database.Database;
  uploadDir: string;
}

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');

function addColumnIfMissing(db: Database.Database, table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

const SALVAGE_TABLE_ORDER = [
  'users',
  'sessions',
  'user_settings',
  'chat_themes',
  'contacts',
  'contact_requests',
  'blocks',
  'conversations',
  'conversation_participants',
  'group_join_requests',
  'group_audit_logs',
  'group_bans',
  'messages',
  'message_reactions',
  'message_receipts',
  'starred_messages',
  'hidden_messages',
  'stories',
  'story_views',
  'story_reactions',
  'muted_stories',
  'story_privacy_targets',
  'calls',
  'notifications',
  'user_reports',
  'audit_events',
  'sticker_packs',
  'stickers',
  'communities',
  'community_members',
  'community_groups',
  'announcement_comments',
  'push_subscriptions',
  'chat_preferences',
  'app_config',
] as const;

function applySafePragmas(db: Database.Database) {
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('wal_autocheckpoint = 100');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -16000');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
}

function isDatabaseHealthy(dbPath: string): boolean {
  if (dbPath === ':memory:' || !fs.existsSync(dbPath)) return true;
  let probe: Database.Database | null = null;
  try {
    probe = new Database(dbPath);
    probe.pragma('busy_timeout = 5000');
    const rows = probe.pragma('integrity_check') as Array<{ integrity_check?: string }>;
    return rows.length === 1 && rows[0]?.integrity_check === 'ok';
  } catch {
    return false;
  } finally {
    try {
      probe?.close();
    } catch {
      // ignore close errors on damaged DB
    }
  }
}

function recoverCorruptDatabase(dbPath: string): void {
  const dir = path.dirname(dbPath);
  const base = path.basename(dbPath);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(dir, 'backups', `corrupt-${stamp}`);
  const tempRecoveredPath = path.join(dir, `${base}.recovering-${Date.now()}`);

  fs.mkdirSync(backupDir, { recursive: true });

  // Open damaged DB read-only to salvage every readable table/row
  let source: Database.Database | null = null;
  let recovered: Database.Database | null = null;

  try {
    recovered = new Database(tempRecoveredPath);
    applySafePragmas(recovered);
    recovered.pragma('foreign_keys = OFF');
    ensureSchemaAndSeed(recovered);

    try {
      source = new Database(dbPath, { readonly: true });
    } catch {
      source = null;
    }

    if (source) {
      for (const table of SALVAGE_TABLE_ORDER) {
        try {
          const destCols = (
            recovered.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>
          ).map((c) => c.name);
          const srcCols = new Set(
            (source.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map((c) => c.name)
          );
          const commonCols = destCols.filter((c) => srcCols.has(c));
          if (commonCols.length === 0) continue;

          const colSql = commonCols.map((c) => `"${c}"`).join(', ');
          const placeholders = commonCols.map(() => '?').join(', ');
          const insertStmt = recovered.prepare(
            `INSERT OR IGNORE INTO "${table}" (${colSql}) VALUES (${placeholders})`
          );

          let rows: Array<Record<string, unknown>> = [];
          try {
            rows = source.prepare(`SELECT ${colSql} FROM "${table}"`).all() as Array<Record<string, unknown>>;
          } catch {
            // Table has a corrupt page: attempt row-by-row salvage via rowid scan
            try {
              const rowIds = source
                .prepare(`SELECT rowid AS _rid FROM "${table}"`)
                .all() as Array<{ _rid: number }>;
              const rowByIdStmt = source.prepare(`SELECT ${colSql} FROM "${table}" WHERE rowid = ?`);
              for (const r of rowIds) {
                try {
                  const row = rowByIdStmt.get(r._rid) as Record<string, unknown> | undefined;
                  if (row) rows.push(row);
                } catch {
                  // skip damaged row
                }
              }
            } catch {
              rows = [];
            }
          }

          if (rows.length > 0) {
            recovered.transaction(() => {
              for (const row of rows) {
                insertStmt.run(...commonCols.map((c) => row[c]));
              }
            })();
          }
        } catch {
          // skip unreadable table
        }
      }
    }

    // Remove orphaned child rows so foreign_key_check is 100% clean
    recovered.pragma('foreign_keys = ON');
    for (let pass = 0; pass < 4; pass++) {
      const fkViolations = recovered.pragma('foreign_key_check') as Array<{
        table: string;
        rowid: number;
      }>;
      if (fkViolations.length === 0) break;
      recovered.pragma('foreign_keys = OFF');
      recovered.transaction(() => {
        for (const v of fkViolations) {
          recovered!.prepare(`DELETE FROM "${v.table}" WHERE rowid = ?`).run(v.rowid);
        }
      })();
      recovered.pragma('foreign_keys = ON');
    }
    recovered.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    try {
      source?.close();
    } catch {
      // ignore
    }
    try {
      recovered?.close();
    } catch {
      // ignore
    }
  }

  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) {
      fs.renameSync(p, path.join(backupDir, `${base}${suffix}`));
    }
  }

  // Clean up any temp WAL/SHM before atomic rename
  for (const suffix of ['-wal', '-shm']) {
    const tp = `${tempRecoveredPath}${suffix}`;
    if (fs.existsSync(tp)) fs.rmSync(tp, { force: true });
  }
  fs.renameSync(tempRecoveredPath, dbPath);
  console.warn(`[db] Recovered corrupt SQLite database; damaged copy archived in ${backupDir}`);
}

export function initDatabase(customDbPath?: string, customUploadDir?: string): DBContext {
  const dbPath = customDbPath || process.env.DB_PATH || path.join(DEFAULT_DATA_DIR, 'inconchat.db');
  const uploadDir = customUploadDir || process.env.UPLOAD_DIR || DEFAULT_UPLOAD_DIR;

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  fs.mkdirSync(uploadDir, { recursive: true });

  if (dbPath !== ':memory:' && !isDatabaseHealthy(dbPath)) {
    recoverCorruptDatabase(dbPath);
  }

  const db = new Database(dbPath);
  applySafePragmas(db);
  ensureSchemaAndSeed(db);

  if (dbPath !== ':memory:') {
    try {
      db.pragma('wal_checkpoint(PASSIVE)');
    } catch {
      // non-fatal passive checkpoint
    }
  }

  runStorageMaintenance(db, uploadDir);

  return { db, uploadDir };
}

export function runStorageMaintenance(db: Database.Database, uploadDir: string) {
  try {
    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const referencedFiles = new Set<string>();
    const allRefs = db.prepare(`
      SELECT media_url FROM messages WHERE media_url IS NOT NULL
      UNION SELECT avatar_url FROM users WHERE avatar_url IS NOT NULL
      UNION SELECT banner_url FROM users WHERE banner_url IS NOT NULL
      UNION SELECT avatar_url FROM conversations WHERE avatar_url IS NOT NULL
      UNION SELECT media_url FROM stories WHERE media_url IS NOT NULL
    `).all() as Array<{ media_url: string }>;

    for (const r of allRefs) {
      if (r.media_url && r.media_url.startsWith('/api/uploads/')) {
        referencedFiles.add(path.basename(r.media_url));
      }
    }

    db.transaction(() => {
      // Clean messages older than 30 days that are unpinned and not starred
      db.prepare(`
        DELETE FROM messages
        WHERE created_at < ? AND is_pinned = 0 AND id NOT IN (SELECT message_id FROM starred_messages)
      `).run(cutoff);
    })();

    if (fs.existsSync(uploadDir)) {
      const files = fs.readdirSync(uploadDir);
      const thirtyDaysAgo = Date.now() - 30 * 86_400_000;
      for (const f of files) {
        const fpath = path.join(uploadDir, f);
        try {
          const stats = fs.statSync(fpath);
          if (stats.isFile() && stats.mtimeMs < thirtyDaysAgo && !referencedFiles.has(f)) {
            fs.unlinkSync(fpath);
          }
        } catch {}
      }
    }
  } catch {
    // ignore maintenance errors
  }
}

function ensureSchemaAndSeed(db: Database.Database) {

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      incon_id TEXT UNIQUE NOT NULL,
      username TEXT,
      email TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      recovery_code_hash TEXT,
      display_name TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      status_emoji TEXT,
      status_text TEXT,
      is_guest INTEGER NOT NULL DEFAULT 0,
      guest_owner_id TEXT,
      last_seen_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_label TEXT NOT NULL DEFAULT 'Web Browser',
      ip_address TEXT,
      created_at TEXT NOT NULL,
      last_active_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      privacy_last_seen TEXT NOT NULL DEFAULT 'everyone',
      privacy_online TEXT NOT NULL DEFAULT 'everyone',
      privacy_photo TEXT NOT NULL DEFAULT 'everyone',
      privacy_about TEXT NOT NULL DEFAULT 'everyone',
      privacy_groups TEXT NOT NULL DEFAULT 'everyone',
      privacy_stories TEXT NOT NULL DEFAULT 'contacts',
      privacy_read_receipts INTEGER NOT NULL DEFAULT 1,
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      notifications_groups INTEGER NOT NULL DEFAULT 1,
      notifications_calls INTEGER NOT NULL DEFAULT 1,
      notifications_sound INTEGER NOT NULL DEFAULT 1,
      notifications_vibration INTEGER NOT NULL DEFAULT 1,
      notifications_preview INTEGER NOT NULL DEFAULT 1,
      dark_theme INTEGER NOT NULL DEFAULT 1,
      app_theme TEXT NOT NULL DEFAULT 'dark',
      language TEXT NOT NULL DEFAULT 'pt-BR',
      font_scale TEXT NOT NULL DEFAULT 'medium',
      high_contrast INTEGER NOT NULL DEFAULT 0,
      reduce_motion INTEGER NOT NULL DEFAULT 0,
      enter_to_send INTEGER NOT NULL DEFAULT 1,
      save_to_gallery INTEGER NOT NULL DEFAULT 0,
      auto_archive_muted INTEGER NOT NULL DEFAULT 0,
      auto_download_wifi INTEGER NOT NULL DEFAULT 1,
      auto_download_mobile INTEGER NOT NULL DEFAULT 0,
      low_data_calls INTEGER NOT NULL DEFAULT 0,
      security_alerts INTEGER NOT NULL DEFAULT 1,
      e2ee_public_key TEXT
    );

    CREATE TABLE IF NOT EXISTS chat_themes (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      wallpaper_type TEXT NOT NULL DEFAULT 'none',
      wallpaper_value TEXT NOT NULL DEFAULT '#000000',
      wallpaper_opacity REAL NOT NULL DEFAULT 1,
      sent_bubble_color TEXT NOT NULL DEFAULT '#FFFFFF',
      sent_text_color TEXT NOT NULL DEFAULT '#000000',
      received_bubble_color TEXT NOT NULL DEFAULT '#1C1C1E',
      received_text_color TEXT NOT NULL DEFAULT '#FFFFFF',
      text_size TEXT NOT NULL DEFAULT 'medium',
      bubble_style TEXT NOT NULL DEFAULT 'ios',
      theme_mode TEXT NOT NULL DEFAULT 'inherit',
      group_wallpaper_type TEXT NOT NULL DEFAULT 'none',
      group_wallpaper_value TEXT NOT NULL DEFAULT '#000000',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_preferences (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      wallpaper_type TEXT NOT NULL DEFAULT 'none',
      wallpaper_value TEXT NOT NULL DEFAULT '#000000',
      wallpaper_opacity REAL NOT NULL DEFAULT 1,
      sent_bubble_color TEXT NOT NULL DEFAULT '#FFFFFF',
      sent_text_color TEXT NOT NULL DEFAULT '#000000',
      received_bubble_color TEXT NOT NULL DEFAULT '#1C1C1E',
      received_text_color TEXT NOT NULL DEFAULT '#FFFFFF',
      text_size TEXT NOT NULL DEFAULT 'medium',
      bubble_style TEXT NOT NULL DEFAULT 'ios',
      theme_mode TEXT NOT NULL DEFAULT 'inherit',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, conversation_id)
    );

    CREATE TABLE IF NOT EXISTS contacts (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      nickname TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, contact_user_id)
    );

    CREATE TABLE IF NOT EXISTS contact_requests (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocks (
      blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (blocker_id, blocked_id)
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('direct', 'group')),
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      invite_code TEXT UNIQUE,
      disappearing_seconds INTEGER,
      perm_send_messages TEXT NOT NULL DEFAULT 'all',
      perm_send_media TEXT NOT NULL DEFAULT 'all',
      perm_edit_info TEXT NOT NULL DEFAULT 'admins',
      perm_add_members TEXT NOT NULL DEFAULT 'admins',
      require_join_approval INTEGER NOT NULL DEFAULT 0,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversation_participants (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
      is_archived INTEGER NOT NULL DEFAULT 0,
      is_muted INTEGER NOT NULL DEFAULT 0,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      draft_text TEXT NOT NULL DEFAULT '',
      last_read_message_id TEXT,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS group_join_requests (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS group_audit_logs (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      forwarded_from_id TEXT,
      type TEXT NOT NULL DEFAULT 'text',
      content TEXT NOT NULL DEFAULT '',
      media_url TEXT,
      media_mime TEXT,
      media_size INTEGER,
      media_name TEXT,
      is_edited INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS message_receipts (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      delivered_at TEXT,
      read_at TEXT,
      PRIMARY KEY (message_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS starred_messages (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, message_id)
    );

    CREATE TABLE IF NOT EXISTS stories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('image', 'video', 'text')),
      media_url TEXT,
      text_content TEXT,
      bg_color TEXT,
      filter_css TEXT,
      overlays_json TEXT,
      privacy TEXT NOT NULL DEFAULT 'contacts',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS story_views (
      story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      viewed_at TEXT NOT NULL,
      PRIMARY KEY (story_id, viewer_id)
    );

    CREATE TABLE IF NOT EXISTS story_reactions (
      id TEXT PRIMARY KEY,
      story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (story_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS muted_stories (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      muted_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, muted_user_id)
    );

    CREATE TABLE IF NOT EXISTS story_privacy_targets (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mode TEXT NOT NULL CHECK (mode IN ('except', 'only')),
      PRIMARY KEY (user_id, target_user_id, mode)
    );

    CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      caller_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      callee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('audio', 'video')),
      status TEXT NOT NULL DEFAULT 'ringing',
      started_at TEXT NOT NULL,
      answered_at TEXT,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      ref_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      event_type TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hidden_messages (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, message_id)
    );

    CREATE TABLE IF NOT EXISTS sticker_packs (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('sticker', 'gif')),
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stickers (
      id TEXT PRIMARY KEY,
      pack_id TEXT NOT NULL REFERENCES sticker_packs(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('emoji', 'image', 'gif')),
      label TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      media_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS communities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      avatar_url TEXT,
      invite_code TEXT UNIQUE NOT NULL,
      announcement_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS community_members (
      community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
      joined_at TEXT NOT NULL,
      PRIMARY KEY (community_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS community_groups (
      community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      added_at TEXT NOT NULL,
      PRIMARY KEY (community_id, conversation_id)
    );

    CREATE TABLE IF NOT EXISTS announcement_comments (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS group_bans (
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      banned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      PRIMARY KEY (conversation_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS user_reports (
      id TEXT PRIMARY KEY,
      reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_incon_id ON users(incon_id);
    CREATE INDEX IF NOT EXISTS idx_users_guest ON users(is_guest, guest_owner_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_participants_user ON conversation_participants(user_id);
    CREATE INDEX IF NOT EXISTS idx_stories_user_exp ON stories(user_id, expires_at);
    CREATE INDEX IF NOT EXISTS idx_calls_users ON calls(caller_id, callee_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at);
    CREATE INDEX IF NOT EXISTS idx_contact_requests_recv ON contact_requests(receiver_id, status);
    CREATE INDEX IF NOT EXISTS idx_contact_requests_send ON contact_requests(sender_id, status);
    CREATE INDEX IF NOT EXISTS idx_contacts_contact_user ON contacts(contact_user_id);
    CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);
    CREATE INDEX IF NOT EXISTS idx_receipts_user_read ON message_receipts(user_id, read_at);
    CREATE INDEX IF NOT EXISTS idx_join_requests_conv ON group_join_requests(conversation_id, status);
    CREATE INDEX IF NOT EXISTS idx_hidden_messages_user ON hidden_messages(user_id, message_id);
    CREATE INDEX IF NOT EXISTS idx_stickers_pack ON stickers(pack_id);
    CREATE INDEX IF NOT EXISTS idx_community_members_user ON community_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_announcement_comments_msg ON announcement_comments(message_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);
  `);

  // Safe migrations for pre-existing local DB files
  const settingsMigrations: Array<[string, string]> = [
    ['privacy_online', "TEXT NOT NULL DEFAULT 'everyone'"],
    ['privacy_photo', "TEXT NOT NULL DEFAULT 'everyone'"],
    ['privacy_about', "TEXT NOT NULL DEFAULT 'everyone'"],
    ['privacy_groups', "TEXT NOT NULL DEFAULT 'everyone'"],
    ['profile_visibility', "TEXT NOT NULL DEFAULT 'public'"],
    ['notifications_groups', 'INTEGER NOT NULL DEFAULT 1'],
    ['notifications_calls', 'INTEGER NOT NULL DEFAULT 1'],
    ['notifications_vibration', 'INTEGER NOT NULL DEFAULT 1'],
    ['notifications_preview', 'INTEGER NOT NULL DEFAULT 1'],
    ['app_theme', "TEXT NOT NULL DEFAULT 'dark'"],
    ['accent_color', "TEXT NOT NULL DEFAULT '#20C878'"],
    ['language', "TEXT NOT NULL DEFAULT 'pt-BR'"],
    ['font_scale', "TEXT NOT NULL DEFAULT 'medium'"],
    ['high_contrast', 'INTEGER NOT NULL DEFAULT 0'],
    ['reduce_motion', 'INTEGER NOT NULL DEFAULT 0'],
    ['enter_to_send', 'INTEGER NOT NULL DEFAULT 1'],
    ['save_to_gallery', 'INTEGER NOT NULL DEFAULT 0'],
    ['auto_archive_muted', 'INTEGER NOT NULL DEFAULT 0'],
    ['auto_download_wifi', 'INTEGER NOT NULL DEFAULT 1'],
    ['auto_download_mobile', 'INTEGER NOT NULL DEFAULT 0'],
    ['compress_media', 'INTEGER NOT NULL DEFAULT 1'],
    ['low_data_calls', 'INTEGER NOT NULL DEFAULT 0'],
    ['security_alerts', 'INTEGER NOT NULL DEFAULT 1'],
    ['pin_auto_lock_minutes', 'INTEGER NOT NULL DEFAULT 0'],
    ['bold_text', 'INTEGER NOT NULL DEFAULT 0'],
    ['large_touch_targets', 'INTEGER NOT NULL DEFAULT 0'],
    ['toggle_labels', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [col, def] of settingsMigrations) {
    addColumnIfMissing(db, 'user_settings', col, def);
  }
  addColumnIfMissing(db, 'users', 'username', 'TEXT');
  addColumnIfMissing(db, 'users', 'banner_url', 'TEXT');
  addColumnIfMissing(db, 'users', 'pin_hash', 'TEXT');
  addColumnIfMissing(db, 'users', 'recovery_code_hash', 'TEXT');
  addColumnIfMissing(db, 'users', 'status_emoji', 'TEXT');
  addColumnIfMissing(db, 'users', 'status_text', 'TEXT');
  addColumnIfMissing(db, 'users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'email_verify_code_hash', 'TEXT');
  addColumnIfMissing(db, 'users', 'email_verify_expires_at', 'TEXT');
  addColumnIfMissing(db, 'users', 'google_sub', 'TEXT');
  addColumnIfMissing(db, 'sessions', 'device_type', "TEXT NOT NULL DEFAULT 'desktop'");
  addColumnIfMissing(db, 'sessions', 'os_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'sessions', 'browser_name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'sessions', 'custom_name', 'TEXT');
  addColumnIfMissing(db, 'stories', 'filter_css', 'TEXT');
  addColumnIfMissing(db, 'stories', 'overlays_json', 'TEXT');
  addColumnIfMissing(db, 'conversation_participants', 'is_pinned', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'conversation_participants', 'is_marked_unread', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'conversation_participants', 'muted_until', 'TEXT');
  addColumnIfMissing(db, 'conversation_participants', 'is_hidden_for_user', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'conversations', 'rules', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, 'conversations', 'privacy', "TEXT NOT NULL DEFAULT 'public'");
  addColumnIfMissing(db, 'conversations', 'invite_expires_at', 'TEXT');
  addColumnIfMissing(db, 'conversations', 'perm_send_messages', "TEXT NOT NULL DEFAULT 'all'");
  addColumnIfMissing(db, 'conversations', 'perm_send_media', "TEXT NOT NULL DEFAULT 'all'");
  addColumnIfMissing(db, 'conversations', 'perm_edit_info', "TEXT NOT NULL DEFAULT 'admins'");
  addColumnIfMissing(db, 'conversations', 'perm_add_members', "TEXT NOT NULL DEFAULT 'admins'");
  addColumnIfMissing(db, 'conversations', 'require_join_approval', 'INTEGER NOT NULL DEFAULT 0');

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
    ON users(LOWER(username))
    WHERE username IS NOT NULL AND username != '';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub_unique
    ON users(google_sub)
    WHERE google_sub IS NOT NULL AND google_sub != '';
  `);

  // Seed default system GIF collection (served cleanly from /gifs/*.gif)
  const hasSysGifs = db.prepare(`SELECT 1 FROM sticker_packs WHERE id = 'sys-gifs'`).get();
  if (!hasSysGifs) {
    const nowIso = new Date().toISOString();
    db.transaction(() => {
      db.prepare(`
        INSERT OR IGNORE INTO sticker_packs (id, user_id, name, kind, is_system, created_at)
        VALUES ('sys-gifs', NULL, 'GIFs Minimalistas', 'gif', 1, ?)
      `).run(nowIso);

      const defaultGifs = [
        { id: 'gif-pulse', label: 'Pulso', content: 'pulso sinal', url: '/gifs/pulse.gif' },
        { id: 'gif-heart', label: 'Coração', content: 'coracao amor afeto', url: '/gifs/heart.gif' },
        { id: 'gif-wave', label: 'Onda', content: 'onda fluxo oi', url: '/gifs/wave.gif' },
        { id: 'gif-spark', label: 'Estrela', content: 'estrela brilho festa', url: '/gifs/spark.gif' },
        { id: 'gif-check', label: 'Confirmado', content: 'ok certo confirmado check', url: '/gifs/check.gif' },
        { id: 'gif-bars', label: 'Áudio', content: 'audio som ritmo musica', url: '/gifs/bars.gif' },
      ];
      const ins = db.prepare(`
        INSERT OR IGNORE INTO stickers (id, pack_id, kind, label, content, media_url, created_at)
        VALUES (?, 'sys-gifs', 'gif', ?, ?, ?, ?)
      `);
      for (const g of defaultGifs) {
        ins.run(g.id, g.label, g.content, g.url, nowIso);
      }
    })();
  }
}

export function seedGuestSandbox(db: Database.Database, guestUserId: string) {
  const now = new Date();
  const iso = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();
  const id = () => crypto.randomUUID();

  const notesConvId = id();
  const demoPeerId = id();
  const demoConvId = id();
  const shortHex = crypto.randomBytes(2).toString('hex').toUpperCase();

  // Strictly clean human sandbox: Personal Notes (self-chat) + 1 isolated test conversation (zero AI personas/bots)
  db.prepare(`
    INSERT INTO users (id, incon_id, email, password_hash, display_name, bio, avatar_url, is_guest, guest_owner_id, last_seen_at, created_at)
    VALUES (?, ?, NULL, 'guest-peer-disabled', ?, ?, ?, 1, ?, ?, ?)
  `).run(
    demoPeerId,
    `INC-DM-${shortHex}`,
    'Marina Oliveira',
    'Contato de demonstração local',
    '/src/assets/images/avatar_sofia_1795263679858.jpg',
    guestUserId,
    iso(-60_000),
    iso(-86_400_000 * 2)
  );
  db.prepare(`INSERT INTO user_settings (user_id) VALUES (?)`).run(demoPeerId);

  db.prepare(`INSERT INTO contacts (user_id, contact_user_id, is_favorite, created_at) VALUES (?, ?, 0, ?)`).run(
    guestUserId,
    demoPeerId,
    iso(-86_400_000)
  );
  db.prepare(`INSERT INTO contacts (user_id, contact_user_id, is_favorite, created_at) VALUES (?, ?, 0, ?)`).run(
    demoPeerId,
    guestUserId,
    iso(-86_400_000)
  );

  // 1. Self Notes chat
  db.prepare(`
    INSERT INTO conversations (id, type, title, description, created_by, created_at, updated_at)
    VALUES (?, 'group', 'Notas Pessoais', 'Espaço privado para rascunhos, links e arquivos.', ?, ?, ?)
  `).run(notesConvId, guestUserId, iso(-3600_000), iso(-120_000));
  db.prepare(`
    INSERT INTO conversation_participants (conversation_id, user_id, role, is_favorite, joined_at)
    VALUES (?, ?, 'owner', 1, ?)
  `).run(notesConvId, guestUserId, iso(-3600_000));
  db.prepare(`
    INSERT INTO messages (id, conversation_id, sender_id, type, content, is_pinned, created_at)
    VALUES (?, ?, ?, 'text', 'Espaço pessoal do INCONCHAT ativo. Teste temas, papéis de parede, emojis iOS e arquivos aqui.', 1, ?)
  `).run(id(), notesConvId, guestUserId, iso(-120_000));

  // 2. Clean 1:1 demo conversation (archivable/removable)
  db.prepare(`
    INSERT INTO conversations (id, type, title, description, created_by, created_at, updated_at)
    VALUES (?, 'direct', '', '', ?, ?, ?)
  `).run(demoConvId, demoPeerId, iso(-7200_000), iso(-300_000));
  db.prepare(`
    INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at)
    VALUES (?, ?, 'member', ?)
  `).run(demoConvId, guestUserId, iso(-7200_000));
  db.prepare(`
    INSERT INTO conversation_participants (conversation_id, user_id, role, joined_at)
    VALUES (?, ?, 'member', ?)
  `).run(demoConvId, demoPeerId, iso(-7200_000));

  const m1 = id();
  db.prepare(`
    INSERT INTO messages (id, conversation_id, sender_id, type, content, created_at)
    VALUES (?, ?, ?, 'text', 'Olá! Você pode arquivar esta conversa, personalizar o papel de parede individual ou testar os stories.', ?)
  `).run(m1, demoConvId, demoPeerId, iso(-300_000));
  db.prepare(`
    INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
    VALUES (?, ?, ?, NULL)
  `).run(m1, guestUserId, iso(-290_000));

  // 1 clean architectural photo story
  db.prepare(`
    INSERT INTO stories (id, user_id, type, media_url, text_content, privacy, expires_at, created_at)
    VALUES (?, ?, 'image', '/src/assets/images/story_architecture_1795263680032.jpg', 'Final de tarde.', 'contacts', ?, ?)
  `).run(id(), demoPeerId, iso(86_400_000 - 1_800_000), iso(-1_800_000));
}

export function cleanupGuestSandbox(db: Database.Database, guestUserId: string) {
  db.transaction(() => {
    db.prepare(`DELETE FROM conversations WHERE id IN (SELECT conversation_id FROM conversation_participants WHERE user_id = ?)`).run(guestUserId);
    db.prepare(`DELETE FROM users WHERE guest_owner_id = ?`).run(guestUserId);
    db.prepare(`DELETE FROM users WHERE id = ? AND is_guest = 1`).run(guestUserId);
  })();
}
