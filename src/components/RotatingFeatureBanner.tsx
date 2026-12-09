import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play, ShieldCheck, Sparkles, Zap, Lock, Globe } from 'lucide-react';
import type { AppLanguage } from '../types.ts';

interface RotatingFeatureBannerProps {
  language: AppLanguage;
}

export function RotatingFeatureBanner({ language }: RotatingFeatureBannerProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [direction, setDirection] = useState<'forward' | 'reverse'>('forward');

  const banners = [
    {
      id: 'e2ee',
      icon: Lock,
      badge: language === 'pt-BR' ? 'Segurança Avançada' : language === 'es-ES' ? 'Seguridad Avanzada' : 'Advanced Security',
      title: language === 'pt-BR' ? 'Criptografia ECDH P-256 de Ponta a Ponta' : language === 'es-ES' ? 'Cifrado E2EE de Extremo a Extremo' : 'End-to-End ECDH P-256 Encryption',
      desc: language === 'pt-BR' ? 'Suas conversas e arquivos são protegidos com chaves criptográficas exclusivas.' : language === 'es-ES' ? 'Tus chats y archivos están protegidos con claves criptográficas exclusivas.' : 'Your chats and files are secured with exclusive cryptographic keys.',
      color: 'from-neutral-900 to-neutral-800 dark:from-neutral-800 dark:to-neutral-900',
    },
    {
      id: 'sync',
      icon: ShieldCheck,
      badge: language === 'pt-BR' ? 'Nuvem & Firebase' : language === 'es-ES' ? 'Nube y Firebase' : 'Cloud & Firebase',
      title: language === 'pt-BR' ? 'Sincronização em Tempo Real' : language === 'es-ES' ? 'Sincronización en Tiempo Real' : 'Real-Time Multi-Device Sync',
      desc: language === 'pt-BR' ? 'Acesse seus chats, contatos e histórias em qualquer lugar com persistência segura.' : language === 'es-ES' ? 'Accede a tus chats, contactos e historias desde cualquier lugar.' : 'Access your chats, contacts, and stories anywhere with secure persistence.',
      color: 'from-zinc-900 to-stone-900 dark:from-zinc-800 dark:to-zinc-900',
    },
    {
      id: 'i18n',
      icon: Globe,
      badge: language === 'pt-BR' ? 'Global & Idiomas' : language === 'es-ES' ? 'Global e Idiomas' : 'Global & Languages',
      title: language === 'pt-BR' ? 'Suporte a 10 Idiomas Globais' : language === 'es-ES' ? 'Soporte para 10 Idiomas Globales' : 'Support for 10 Global Languages',
      desc: language === 'pt-BR' ? 'Alterne instantaneamente entre Português, Inglês, Espanhol, Francês, Alemão e mais.' : language === 'es-ES' ? 'Cambia instantáneamente entre Portugués, Inglés, Español, Francés y más.' : 'Instantly switch between Portuguese, English, Spanish, French, German, and more.',
      color: 'from-neutral-900 to-zinc-900 dark:from-neutral-900 dark:to-neutral-800',
    },
    {
      id: 'speed',
      icon: Zap,
      badge: language === 'pt-BR' ? 'Performance' : language === 'es-ES' ? 'Rendimiento' : 'High Performance',
      title: language === 'pt-BR' ? 'Interface iOS & WhatsApp Fluida' : language === 'es-ES' ? 'Interfaz iOS y WhatsApp Fluida' : 'Fluid iOS & WhatsApp Interface',
      desc: language === 'pt-BR' ? 'Design minimalista monocromático com transições suaves e feedback tátil.' : language === 'es-ES' ? 'Diseño minimalista monocromático con transiciones fluidas.' : 'Minimalist monochrome design with fluid transitions and haptic feedback.',
      color: 'from-zinc-900 to-neutral-900 dark:from-zinc-900 dark:to-zinc-800',
    },
  ];

  useEffect(() => {
    if (isPaused) return;
    const timer = setInterval(() => {
      setCurrentIndex((prev) => {
        if (direction === 'forward') {
          return (prev + 1) % banners.length;
        } else {
          return (prev - 1 + banners.length) % banners.length;
        }
      });
    }, 4500);
    return () => clearInterval(timer);
  }, [isPaused, direction, banners.length]);

  const handleNext = () => {
    setDirection('forward');
    setCurrentIndex((prev) => (prev + 1) % banners.length);
  };

  const handlePrev = () => {
    setDirection('reverse');
    setCurrentIndex((prev) => (prev - 1 + banners.length) % banners.length);
  };

  const toggleReverseDirection = () => {
    setDirection((prev) => (prev === 'forward' ? 'reverse' : 'forward'));
  };

  const current = banners[currentIndex];
  const IconComponent = current.icon;

  return (
    <div className="relative overflow-hidden rounded-3xl border border-black/10 bg-gradient-to-br from-white to-[#F2F2F7] p-5 shadow-lg dark:border-white/10 dark:from-[#1C1C1E] dark:to-[#101010] text-black dark:text-white">
      {/* Background Decorative Glow */}
      <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-black/5 dark:bg-white/5 blur-2xl pointer-events-none" />
      <div className="absolute -left-10 -bottom-10 h-32 w-32 rounded-full bg-black/5 dark:bg-white/5 blur-2xl pointer-events-none" />

      <div className="relative z-10 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-black text-white dark:bg-white dark:text-black shadow-md">
              <IconComponent className="h-4 w-4" />
            </span>
            <span className="rounded-full bg-black/5 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase dark:bg-white/10">
              {current.badge}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleReverseDirection}
              title={direction === 'forward' ? 'Inverter sentido (Reversando)' : 'Sentido normal'}
              className={`flex h-8 w-8 items-center justify-center rounded-xl border transition-colors ${
                direction === 'reverse'
                  ? 'border-black bg-black text-white dark:border-white dark:bg-white dark:text-black'
                  : 'border-black/10 bg-white/80 hover:bg-black/5 dark:border-white/10 dark:bg-black/40 dark:hover:bg-white/10'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={handlePrev}
              title="Anterior (Reversar)"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-black/10 bg-white/80 hover:bg-black/5 dark:border-white/10 dark:bg-black/40 dark:hover:bg-white/10 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setIsPaused(!isPaused)}
              title={isPaused ? 'Reproduzir' : 'Pausar'}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-black/10 bg-white/80 hover:bg-black/5 dark:border-white/10 dark:bg-black/40 dark:hover:bg-white/10 transition-colors"
            >
              {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={handleNext}
              title="Próximo"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-black/10 bg-white/80 hover:bg-black/5 dark:border-white/10 dark:bg-black/40 dark:hover:bg-white/10 transition-colors"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="min-h-[64px]">
          <h3 className="text-sm font-bold tracking-tight">{current.title}</h3>
          <p className="mt-1 text-xs text-[#8E8E93] leading-relaxed">{current.desc}</p>
        </div>

        {/* Indicators & Direction status */}
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1.5">
            {banners.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setCurrentIndex(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === currentIndex ? 'w-6 bg-black dark:bg-white' : 'w-1.5 bg-black/20 dark:bg-white/20'
                }`}
              />
            ))}
          </div>

          <span className="font-mono-tabular text-[10px] text-[#8E8E93]">
            {direction === 'reverse' ? '◀ Reversando' : '▶ Automático'} · {currentIndex + 1}/{banners.length}
          </span>
        </div>
      </div>
    </div>
  );
}
