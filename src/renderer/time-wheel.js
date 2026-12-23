const pad = n => String(n).padStart(2, '0');

// The text input remains the only submitted value, including the 24:00 boundary.
export function attachTimeWheel(input, end = false) {
  const box = document.createElement('div');
  box.className = 'time-wheel';
  const pair = document.createElement('div');
  input.closest('label').after(pair);
  pair.className = 'time-pair';
  pair.append(input.closest('label'), box);
  let value = [0, 0];
  const max = i => i ? (value[0] === 24 ? 0 : 59) : (end ? 24 : 23);
  const columns = ['小时', '分钟'].map((unit, i) => {
    const column = document.createElement('div');
    column.tabIndex = 0;
    column.setAttribute('role', 'spinbutton');
    column.setAttribute('aria-label', input.getAttribute('aria-label') + unit);
    column.setAttribute('aria-valuemin', '0');
    column.title = '滚轮、上下拖动或方向键调整' + unit;
    column.innerHTML = '<span></span><b></b><span></span>';
    box.append(column);
    function step(delta) {
      if (input.disabled) return;
      value[i] = Math.min(max(i), Math.max(0, value[i] + delta));
      if (value[0] === 24) value[1] = 0;
      input.value = value.map(pad).join(':');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    column.addEventListener('wheel', event => {
      if (event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      step(Math.sign(event.deltaY));
    }, { passive: false });
    column.onkeydown = event => {
      if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      step(event.key === 'ArrowDown' ? 1 : -1);
    };
    let anchor, click;
    column.onpointerdown = event => {
      if (event.button !== 0) return;
      column.setPointerCapture(event.pointerId);
      anchor = event.clientY;
      click = [...column.children].indexOf(event.target) - 1;
    };
    column.onpointermove = event => {
      if (!column.hasPointerCapture(event.pointerId)) return;
      const distance = Math.trunc((anchor - event.clientY) / 20);
      if (distance) {
        click = 0;
        anchor -= distance * 20;
        step(distance);
      }
    };
    column.onpointerup = event => {
      if (column.hasPointerCapture(event.pointerId) && Math.abs(click) === 1) step(click);
    };
    return column;
  });
  function sync() {
    pair.hidden = input.disabled;
    if (input.value && input.validity.valid) value = input.value.split(':').map(Number);
    columns.forEach((column, i) => {
      const n = value[i];
      column.setAttribute('aria-valuemax', max(i));
      column.setAttribute('aria-valuenow', n);
      column.children[0].textContent = n ? pad(n - 1) : '';
      column.children[1].textContent = pad(n);
      column.children[2].textContent = n < max(i) ? pad(n + 1) : '';
    });
  }
  input.addEventListener('input', sync);
  sync();
  return sync;
}
