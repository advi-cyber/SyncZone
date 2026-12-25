export function BrandMark({ size = 'md' }: { size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-7 w-7 rounded-lg' : 'h-8 w-8 rounded-lg';
  return (
    <span
      className={`inline-flex ${box} shrink-0 items-center justify-center bg-slate-900 text-white`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 8.5h11.5M12 4.5l4 4-4 4" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M20 15.5H8.5M12 11.5l-4 4 4 4" />
      </svg>
    </span>
  );
}
