// Apply the saved theme before first paint to avoid a flash.
try {
  var t = localStorage.getItem('vitalhis.theme') || 'system';
  if (t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
} catch (e) {}
