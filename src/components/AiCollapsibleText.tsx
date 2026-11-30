import { useEffect, useRef, useState, type ReactNode } from 'react';

interface AiCollapsibleTextProps {
  children: ReactNode;
  /** Líneas visibles cuando está plegado. */
  lines?: number;
  className?: string;
}

/**
 * Texto generado por IA con altura acotada. Si el contenido supera las líneas
 * configuradas, se pliega con un degradado y un botón para expandirlo. El
 * estado es local al turno, así que no hay saltos de layout al releer el chat.
 */
export function AiCollapsibleText({ children, lines = 3, className = '' }: AiCollapsibleTextProps) {
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (expanded) return;
    const element = ref.current;
    if (!element) return;
    const measure = () => setOverflowing(element.scrollHeight > element.clientHeight + 2);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, lines]);

  return (
    <div className={`ai-text${className ? ` ${className}` : ''}${expanded ? ' is-expanded' : ' is-collapsed'}${overflowing && !expanded ? ' is-clipped' : ''}`}>
      <div
        ref={ref}
        className="ai-text-body"
        style={{ '--ai-lines': lines } as React.CSSProperties}
      >
        {children}
      </div>
      {overflowing && (
        <button type="button" className="ai-text-toggle" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
          {expanded ? 'Ver menos' : 'Ver completo'}
        </button>
      )}
    </div>
  );
}
