// Interaksi kecil dashboard (tanpa inline script agar lolos CSP)
document.addEventListener('click', (event) => {
  const copyBtn = event.target.closest('[data-copy]');
  if (!copyBtn) return;
  const el = document.getElementById(copyBtn.dataset.copy);
  if (!el) return;
  navigator.clipboard.writeText(el.textContent.trim()).then(() => {
    const original = copyBtn.textContent;
    copyBtn.textContent = 'Tersalin ✓';
    setTimeout(() => { copyBtn.textContent = original; }, 1500);
  });
});

document.addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-confirm]');
  if (form && !window.confirm(form.dataset.confirm)) {
    event.preventDefault();
  }
});
