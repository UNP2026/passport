// Підказка з назвою колонки для будь-якої клітинки таблиці.
// Один делегований обробник на весь документ: при наведенні на <td> знаходимо заголовок
// колонки в <thead> (з урахуванням colSpan) і ставимо title = «Колонка» або «Колонка: власна підказка».
// Щоб задати інший текст заголовка для підказки, додайте до <th> атрибут data-col-title.

const clean = (s) => (s || "").replace(/[↕↑↓▲▼⇅]/g, "").replace(/\s+/g, " ").trim();

function columnIndex(cell) {
  let idx = 0;
  let el = cell.previousElementSibling;
  while (el) {
    idx += el.colSpan || 1;
    el = el.previousElementSibling;
  }
  return idx;
}

function headerTextAt(table, idx) {
  const thead = table.tHead;
  if (!thead || !thead.rows.length) return "";
  // Найнижчий рядок заголовка — він відповідає колонкам
  const row = thead.rows[thead.rows.length - 1];
  let pos = 0;
  for (const th of row.cells) {
    const span = th.colSpan || 1;
    if (idx >= pos && idx < pos + span) {
      return clean(th.getAttribute("data-col-title") || th.innerText || th.textContent);
    }
    pos += span;
  }
  return "";
}

function onMouseOver(e) {
  const td = e.target instanceof Element ? e.target.closest("td") : null;
  if (!td || (td.colSpan || 1) > 2) return; // порожні рядки / підсумки на всю ширину
  const table = td.closest("table");
  if (!table) return;
  const header = headerTextAt(table, columnIndex(td));
  if (!header) return;
  if (td.dataset.colTip === header) return; // уже встановлено

  if (td.dataset.origTitle === undefined) td.dataset.origTitle = td.getAttribute("title") || "";
  const own = td.dataset.origTitle;
  td.setAttribute("title", own && own !== header ? `${header}: ${own}` : header);
  td.dataset.colTip = header;
}

let installed = false;
export function installTableHeaderTooltips() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("mouseover", onMouseOver, { passive: true });
}
