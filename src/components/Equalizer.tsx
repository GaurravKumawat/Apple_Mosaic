import { cn } from '../lib/format';

interface EqualizerProps {
  playing?: boolean;
  className?: string;
  barClassName?: string;
  height?: number;
}

/** Animated 4-bar equalizer used for the currently playing track. */
export function Equalizer({ playing = true, className, barClassName, height = 14 }: EqualizerProps) {
  return (
    <span
      className={cn('inline-flex items-end justify-center gap-[2px]', !playing && 'eq-paused', className)}
      style={{ height }}
      aria-hidden="true"
    >
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          className={cn('eq-bar', barClassName)}
          style={{ height: '100%', animationPlayState: playing ? 'running' : 'paused', opacity: playing ? 1 : 0.65 }}
        />
      ))}
    </span>
  );
}
