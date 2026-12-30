import { MonitorSmartphone, Play, Smartphone, X } from 'lucide-react';
import { useAuthStore } from '../store/auth';
import { useHandoffStore } from '../store/handoff';
import { usePlayerStore } from '../store/player';
import { usePrivacyStore } from '../store/privacy';
import { clipProgressForTrack, playRangeBounds } from '../lib/bestPart';
import { formatTime } from '../lib/format';
import { toast } from '../store/ui';

/** Floating "Continue from <device> at m:ss" handoff prompt. */
export function HandoffPrompt() {
  const user = useAuthStore((s) => s.user);
  const prompt = useHandoffStore((s) => s.prompt);
  const dismiss = useHandoffStore((s) => s.dismiss);
  const privateListening = usePrivacyStore((s) => s.privateListening);

  if (!user || !prompt || privateListening) return null;
  const { state } = prompt;
  const activeRange = state.playRange && state.playRange.trackId === state.trackId ? state.playRange : null;
  const bounds = activeRange ? playRangeBounds(activeRange, state.duration) : null;
  const shown = bounds ? clipProgressForTrack(state.progress, activeRange, state.duration) : state.progress;
  const time = formatTime(Math.max(0, shown || 0));
  const isPhone = /iphone|android|ipad|mobile/i.test(prompt.deviceName);
  const DeviceIcon = isPhone ? Smartphone : MonitorSmartphone;

  const resume = () => {
    usePlayerStore.getState().applyHandoff(state);
    dismiss(prompt.key);
    toast(`Continuing from ${prompt.deviceName}`, 'check');
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--safe-bottom)+86px)] z-[75] flex justify-center px-3 lg:bottom-[96px]">
      <div className="glass-pop pointer-events-auto flex w-full max-w-[430px] items-center gap-3 rounded-[16px] !bg-[#18181b]/95 px-3.5 py-2.5 shadow-[0_16px_46px_rgba(0,0,0,0.55)] animate-fade-in">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/20 text-accent-soft">
          <DeviceIcon className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-white">
            Continue from {prompt.deviceName} at {time}
          </p>
          <p className="truncate text-[11.5px] text-white/50">
            {state.trackTitle}
            {state.trackArtist ? ` · ${state.trackArtist}` : ''}
            {bounds ? ' · Best Part' : ''}
          </p>
        </div>
        <button
          type="button"
          aria-label="Continue listening from this device"
          onClick={resume}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-white px-3 text-[12.5px] font-semibold text-black transition-colors hover:bg-white/90 active:scale-95"
        >
          <Play className="h-[13px] w-[13px] fill-current" />
          Continue
        </button>
        <button
          type="button"
          aria-label="Dismiss continue listening"
          onClick={() => dismiss(prompt.key)}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/50 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="h-[15px] w-[15px]" />
        </button>
      </div>
    </div>
  );
}
