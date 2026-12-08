import { telHref } from '../lib/text.js';

// Small building blocks shared by the pages.
export function Btn({ href, children, kind = 'primary', external, className = '', ...rest }) {
  const cls = `btn btn-${kind} ${className}`.trim();
  const ext = external || /^https?:/.test(href || '');
  if (!href) return <button type="button" className={cls} {...rest}>{children}</button>;
  return <a href={href} className={cls} {...(ext ? { target: '_blank', rel: 'noopener' } : {})} {...rest}>{children}</a>;
}

export function Pic({ img, alt = '', sizes = '100vw', className = '', loading = 'lazy', fetchpriority }) {
  if (!img) return null;
  const src = `${img.src}.webp`;
  const small = `${img.src}-s.webp`;
  const full = Math.min(img.w, 1600);
  const srcSet = full > 720 ? `${small} 720w, ${src} ${full}w` : undefined; // a small picture has no useful second size
  return (
    <img className={className} src={src} srcSet={srcSet} sizes={srcSet ? sizes : undefined}
      width={img.w} height={img.h} alt={alt} loading={loading} decoding="async" {...(fetchpriority ? { fetchpriority } : {})} />
  );
}

export function Tag({ children, tone = 'green' }) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

export function Phone({ phone }) {
  return <a className="phone" href={telHref(phone)} dir="ltr">{phone}</a>;
}

// The row of things you can do at a branch: book, order, celebrate.
export function Actions({ branch, size = 'md' }) {
  const a = branch.actions || {};
  const items = [];
  if (a.reserve) items.push({ href: a.reserve, label: 'הזמינו שולחן', kind: 'primary' });
  if (a.delivery) items.push({ href: a.delivery, label: 'הזמינו משלוח', kind: 'outline' });
  if (a.pickup) items.push({ href: a.pickup, label: a.pickupLabel || 'איסוף עצמי', kind: 'outline' });
  if (a.event) items.push({ href: a.event, label: 'לחגוג אירוע', kind: 'outline' });
  if (!items.length) return null;
  return (
    <div className={`actions actions-${size}`}>
      {items.map((it) => <Btn key={it.label} href={it.href} kind={it.kind} external>{it.label}</Btn>)}
    </div>
  );
}

export function Section({ id, className = '', tone, children, narrow }) {
  return (
    <section id={id} className={`section ${tone ? `tone-${tone}` : ''} ${className}`.trim()}>
      <div className={narrow ? 'wrap wrap-narrow' : 'wrap'}>{children}</div>
    </section>
  );
}

export function SectionTitle({ latin, children, as: As = 'h2', align }) {
  return (
    <header className={`section-title ${align ? `align-${align}` : ''}`}>
      {latin ? <span className="latin" lang="it" dir="ltr">{latin}</span> : null}
      <As>{children}</As>
    </header>
  );
}

export function Hours({ hours }) {
  if (!hours?.length) return null;
  return (
    <dl className="hours">
      {hours.map((h) => (
        <div key={h.label}><dt>{h.label}</dt><dd>{h.value}</dd></div>
      ))}
    </dl>
  );
}
