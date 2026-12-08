import { useEffect, useState } from 'react';
import { Pic } from './ui.js';

// A grid of the branch's pictures; a click opens the picture large.
export default function Gallery({ images, name }) {
  const [open, setOpen] = useState(-1);
  useEffect(() => {
    if (open < 0) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(-1);
      if (e.key === 'ArrowLeft') setOpen((i) => (i + 1) % images.length);
      if (e.key === 'ArrowRight') setOpen((i) => (i - 1 + images.length) % images.length);
    };
    document.addEventListener('keydown', onKey);
    document.documentElement.classList.add('modal-open');
    return () => { document.removeEventListener('keydown', onKey); document.documentElement.classList.remove('modal-open'); };
  }, [open, images.length]);
  if (!images?.length) return null;
  return (
    <>
      <ul className="gallery">
        {images.map((img, i) => (
          <li key={img.src} className={img.h > img.w ? 'tall' : ''}>
            <button type="button" onClick={() => setOpen(i)} aria-label={`תמונה ${i + 1} מתוך ${images.length}, ${name}`}>
              <Pic img={img} alt="" sizes="(min-width: 900px) 30vw, 50vw" />
            </button>
          </li>
        ))}
      </ul>
      {open >= 0 ? (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={`${name}, תמונה ${open + 1} מתוך ${images.length}`} onClick={() => setOpen(-1)}>
          <button type="button" className="lb-close" aria-label="סגירה" onClick={() => setOpen(-1)}>×</button>
          <button type="button" className="lb-prev" aria-label="הקודמת" onClick={(e) => { e.stopPropagation(); setOpen((open - 1 + images.length) % images.length); }}>›</button>
          <img src={`${images[open].src}.webp`} alt="" onClick={(e) => e.stopPropagation()} />
          <button type="button" className="lb-next" aria-label="הבאה" onClick={(e) => { e.stopPropagation(); setOpen((open + 1) % images.length); }}>‹</button>
        </div>
      ) : null}
    </>
  );
}
