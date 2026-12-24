import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';

export function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-5 px-6 text-center">
      <div className="grid h-16 w-16 place-items-center rounded-full bg-white/[0.06] text-white/50">
        <Compass className="h-8 w-8" />
      </div>
      <div>
        <p className="eyebrow">Error 404</p>
        <h1 className="mt-1.5 text-[28px] font-bold tracking-[-0.02em] text-white">Page not found</h1>
        <p className="mt-2 max-w-sm text-sm text-secondary">The page you’re looking for doesn’t exist or has been moved.</p>
      </div>
      <Link to="/" className="btn-primary">
        Back to Home
      </Link>
    </div>
  );
}
