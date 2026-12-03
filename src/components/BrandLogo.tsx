interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandLogoProps['size']>, string> = {
  sm: 'h-9 w-9 rounded-xl',
  md: 'h-10 w-10 rounded-xl',
  lg: 'h-12 w-12 rounded-2xl',
};

export function BrandLogo({ size = 'md', className = '' }: BrandLogoProps) {
  return (
    <div
      className={`relative overflow-hidden bg-white ring-1 ring-blue-300/35 shadow-md shadow-blue-950/50 shrink-0 ${SIZE_CLASSES[size]} ${className}`}
    >
      <img
        src={`${import.meta.env.BASE_URL}assets/aistudio/Logo_Pau_brasil_fa807d51.png`}
        alt="Logo Pau Brasil"
        className="pointer-events-none select-none absolute left-1/2 -translate-x-1/2 top-[7%] w-[172%] max-w-none h-auto"
      />
    </div>
  );
}
