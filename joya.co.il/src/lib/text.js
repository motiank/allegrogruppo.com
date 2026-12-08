export const escapeHtml = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const telHref = (phone) => `tel:${String(phone || '').replace(/[^\d+]/g, '')}`;

// Plain prose with an optional "## " heading line, used by the blog posts.
export const isHeading = (line) => /^## /.test(line);
