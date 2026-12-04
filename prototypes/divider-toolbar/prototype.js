(() => {
  'use strict';
  const categories = [
    {key: 'line', label: '线型', styles: [['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线'], ['double', '双线'], ['fade', '渐隐'], ['wave', '波浪'], ['zigzag', '锯齿'], ['sketch', '手绘'], ['triple-dot', '三点'], ['diamond', '菱形']]},
    {key: 'tape', label: '贴纸胶带', styles: [['tape-dot-black', '彩色细纹'], ['tape-grid-pattern', '交错格纹'], ['tape-regular-lines', '幻彩条纹'], ['tape-gradient-blocks', '渐变色块'], ['tape-gray-lines', '灰调纹理']]},
    {key: 'edge', label: '花边', styles: [['edge-grass', '枝叶'], ['edge-flower', '花簇'], ['edge-vine', '藤蔓'], ['edge-daisy', '雏菊'], ['edge-stars', '星芒'], ['edge-berries', '浆果']]},
  ];
  const lengths = [['short', '短'], ['medium', '中'], ['long', '长'], ['full', '通栏']];
  const thicknesses = [['thin', '细'], ['regular', '常规'], ['thick', '粗']];
  const colors = ['#434a57', '#929aaa', '#b9c8df', '#466ed4', '#6b8a74', '#bd737c', '#c49a5b', '#e9e1d2', '#e2a69b', '#c4a8ca', '#a2c6b4', '#88b9c9', '#5c5290', '#ffffff'];
  const variants = [
    {id: 'a', name: '紧凑网格', description: '沿用熟悉的设置顺序，减轻边框与视觉重量。'},
    {id: 'b', name: '横向快调', description: '样式横向展开，长度与粗细并列，减少纵向查找。'},
    {id: 'c', name: '分类侧栏', description: '分类常驻左侧，将样式浏览与外观调整分开。'},
    {id: 'd', name: '快捷工具条', description: '常用参数横向常驻，完整样式库按需展开，减少对正文的遮挡。'},
    {id: 'e', name: '自适应面板', description: '空间足够时左样式、右外观；空间不足时自动切换为紧凑网格。'},
  ];
  const view = document.body.dataset.view;
  let previewObserver;
  document.body.dataset.single = String(['a', 'b', 'c', 'd', 'e'].includes(view));
  const defaults = () => ({category: 'line', style: 'solid', length: 'full', thickness: 'thin', opacity: 100, color: '', open: true, libraryOpen: false});
  const storageKey = 'blockcraft-divider-prototype-v1';
  const states = {};
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch {}
  for (const variant of variants) {
    const s = {...defaults(), ...saved[variant.id], open: true};
    if (!categories.some(c => c.key === s.category)) s.category = 'line';
    if (!categories.some(c => c.styles.some(([key]) => key === s.style))) s.style = 'solid';
    if (!lengths.some(([key]) => key === s.length)) s.length = 'full';
    if (!thicknesses.some(([key]) => key === s.thickness)) s.thickness = 'thin';
    if (!/^#[0-9a-f]{6}$/i.test(s.color)) s.color = '';
    s.opacity = Math.max(10, Math.min(100, Math.round((Number(s.opacity) || 100) / 5) * 5));
    states[variant.id] = s;
  }
  const icon = name => `<i class="bc_icon bc_${name}" aria-hidden="true"></i>`;
  const save = () => { try { localStorage.setItem(storageKey, JSON.stringify(states)); } catch {} };
  const styleLabel = key => categories.flatMap(c => c.styles).find(([id]) => id === key)?.[1] || '';
  const sample = (s, style = s.style) => `<span data-blockcraft-root="true" class="render-host" style="--bc-divider-line-color:${s.color || 'var(--bc-divider-color)'}"><span class="divider-block"><span class="bc-block-content"><span class="divide-line ${style}" data-length="${s.length}" data-thickness="${s.thickness}" style="opacity:${s.opacity / 100}"></span></span></span></span>`;
  function tabs(s, id) {
    return `<div class="tabs" role="tablist" aria-label="分割线样式类型"${id === 'c' ? ' aria-orientation="vertical"' : ''}>${categories.map(c => `<button type="button" role="tab" id="tab-${id}-${c.key}" data-category="${c.key}" aria-controls="gallery-${id}" aria-selected="${s.category === c.key}" tabindex="${s.category === c.key ? 0 : -1}">${c.label}</button>`).join('')}</div>`;
  }
  function gallery(s, id) {
    const category = categories.find(c => c.key === s.category);
    return `<div class="gallery" id="gallery-${id}" role="tabpanel" aria-labelledby="tab-${id}-${s.category}" data-category="${s.category}">${category.styles.map(([key, name]) => `<button type="button" class="style-option" data-style="${key}" title="${name}" aria-label="${name}" aria-pressed="${s.style === key}">${sample(s, key)}<span class="style-label">${name}</span></button>`).join('')}</div>`;
  }
  const segments = (s, field, options, label) => `<div class="field"><span class="field-label">${label}</span><div class="segments" role="group" aria-label="分割线${label}">${options.map(([key, name]) => `<button type="button" data-field="${field}" data-value="${key}" aria-pressed="${s[field] === key}">${name}</button>`).join('')}</div></div>`;
  function palette(s, id) {
    return `<div class="color-popover" id="palette-${id}" hidden><p>线条颜色</p><div class="swatches" role="group" aria-label="预设颜色">${colors.map(color => `<button type="button" class="swatch" data-color="${color}" aria-label="${color}" aria-pressed="${s.color === color}" style="--chip:${color}"></button>`).join('')}</div><label class="color-custom">自定义颜色<input type="color" value="${s.color || '#9ca3ad'}" aria-label="自定义线条颜色"></label><button type="button" class="color-default" data-color="">使用默认颜色</button></div>`;
  }
  function colorControl(s, id) {
    const trigger = id === 'b' ? icon('gengduo1') : `<span class="color-chip" style="--chip:${s.color || '#9ca3ad'}"></span><span>${s.color ? s.color.toUpperCase() : '默认颜色'}</span>${icon('chevron-down')}`;
    const control = `<div class="color-control"><button type="button" class="color-trigger" aria-label="选择线条颜色" aria-expanded="false" aria-controls="palette-${id}">${trigger}</button>${palette(s, id)}</div>`;
    return `<div class="field color-field"${s.category === 'tape' ? ' hidden' : ''}><span class="field-label">线色</span>${id === 'b' ? `<div class="inline-colors">${colors.slice(0, 7).map(color => `<button type="button" class="swatch" data-color="${color}" aria-label="${color}" aria-pressed="${s.color === color}" style="--chip:${color}"></button>`).join('')}${control}</div>` : control}</div>`;
  }
  function controls(s, id) {
    return `<div class="controls">${segments(s, 'length', lengths, '长度')}${segments(s, 'thickness', thicknesses, '粗细')}${colorControl(s, id)}<label class="field opacity"><span class="field-label">不透明度</span><input type="range" min="10" max="100" step="5" value="${s.opacity}" aria-label="分割线不透明度"><output>${s.opacity}%</output></label></div>`;
  }
  function panel(s, id) {
    if (!s.open) return '<div class="panel-closed">点击上方分割线，继续调整样式</div>';
    if (id === 'd') {
      return `<div class="panel quick-panel" aria-label="快捷工具条分割线设置"><div class="quick-rail"><button type="button" class="quick-style-trigger" aria-expanded="${s.libraryOpen}" aria-controls="quick-library-d">${icon('shixian')}<span>${styleLabel(s.style)}</span>${icon('chevron-down')}</button><span class="rail-separator"></span><label class="quick-select"><span>长度</span><select data-quick-field="length" aria-label="分割线长度">${lengths.map(([k, l]) => `<option value="${k}"${s.length === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><label class="quick-select"><span>粗细</span><select data-quick-field="thickness" aria-label="分割线粗细">${thicknesses.map(([k, l]) => `<option value="${k}"${s.thickness === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><span class="rail-separator"></span>${colorControl(s, id)}<label class="field opacity quick-opacity"><input type="range" min="10" max="100" step="5" value="${s.opacity}" aria-label="分割线不透明度"><output>${s.opacity}%</output></label></div><div class="quick-library" id="quick-library-d"${s.libraryOpen ? '' : ' hidden'}>${tabs(s, id)}${gallery(s, id)}<p class="library-hint">选择样式即时预览，再次点击工具条中的样式名称收起。</p></div></div>`;
    }
    if (id === 'e') {
      return `<div class="panel wide-panel" aria-label="自适应分割线设置"><div class="wide-browser"><div class="wide-title">样式</div>${tabs(s, id)}${gallery(s, id)}</div><div class="wide-appearance"><div class="wide-title">外观</div>${controls(s, id)}</div></div>`;
    }
    return `<div class="panel" aria-label="${variants.find(v => v.id === id).name}分割线设置">${id === 'c' ? `<div class="panel-heading"><strong>分割线</strong><button type="button" class="icon-button close-panel" aria-label="收起分割线设置">${icon('x-01')}</button></div><div class="library-browser">${tabs(s, id)}${gallery(s, id)}</div>` : `${tabs(s, id)}${gallery(s, id)}`}${controls(s, id)}</div>`;
  }
  function summary(s) {
    return `${styleLabel(s.style)} · ${lengths.find(([k]) => k === s.length)[1]} · ${thicknesses.find(([k]) => k === s.thickness)[1]} · ${s.opacity}%`;
  }
  function render() {
    document.querySelector('#comparison').innerHTML = variants.filter(v => view === 'all' ? ['a', 'b', 'c'].includes(v.id) : view === 'explorations' ? ['d', 'e'].includes(v.id) : v.id === view).map(v => {
      const s = states[v.id];
      return `<section class="variant variant-${v.id}" data-variant="${v.id}" aria-labelledby="heading-${v.id}"><div class="variant-heading"><span class="variant-letter">${v.id.toUpperCase()}</span><h2 id="heading-${v.id}">${v.name}</h2></div><p class="variant-description">${v.description}</p><div class="paper"><h3>春日散记</h3><p>把日常里细小的美好，<br>慢慢整理成值得留存的片段。</p><button type="button" class="document-divider" aria-label="编辑分割线" aria-expanded="${s.open}">${sample(s)}</button><p class="doc-after">让文字有停顿，也让思绪有呼吸。</p></div><div class="panel-zone">${panel(s, v.id)}</div><p class="current-setting" aria-live="polite">${summary(s)}</p></section>`;
    }).join('');
    document.querySelector(`[data-view-link="${view}"]`)?.setAttribute('aria-current', 'page');
    observePreviewWidth();
  }
  function observePreviewWidth() {
    previewObserver?.disconnect();
    const output = document.querySelector('#preview-width-value');
    const zone = document.querySelector('.variant-e .panel-zone');
    if (!output || !zone) return;
    previewObserver = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      output.value = `${width}px`;
      document.querySelector('#preview-layout').textContent = width >= 500 ? '双栏面板' : '紧凑网格';
    });
    previewObserver.observe(zone);
  }
  function setPreviewWidth(value) {
    const input = document.querySelector('#preview-width');
    if (!input) return;
    input.value = String(value);
    document.querySelector('#comparison').style.setProperty('--preview-width', `${Number(input.value)}px`);
    document.querySelectorAll('[data-preview-width]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.previewWidth === input.value));
    });
  }
  function refresh(id, focusSelector) {
    const section = document.querySelector(`[data-variant="${id}"]`);
    section.querySelector('.panel-zone').innerHTML = panel(states[id], id);
    section.querySelector('.document-divider').innerHTML = sample(states[id]);
    section.querySelector('.document-divider').setAttribute('aria-expanded', String(states[id].open));
    section.querySelector('.current-setting').textContent = summary(states[id]);
    if (focusSelector) section.querySelector(focusSelector)?.focus({preventScroll: true});
    save();
  }
  function closePalettes() {
    document.querySelectorAll('.color-popover').forEach(p => p.hidden = true);
    document.querySelectorAll('.color-trigger').forEach(b => b.setAttribute('aria-expanded', 'false'));
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.previewWidth) { setPreviewWidth(button.dataset.previewWidth); return; }
    if (button?.classList.contains('reset-all')) { for (const v of variants) states[v.id] = defaults(); save(); render(); return; }
    if (!button && event.target.closest('.color-popover')) return;
    const section = button?.closest('[data-variant]');
    if (!section) { closePalettes(); return; }
    const id = section.dataset.variant;
    const s = states[id];
    if (button.classList.contains('color-trigger')) {
      const palette = section.querySelector('.color-popover');
      const shouldOpen = palette.hidden;
      closePalettes();
      palette.hidden = !shouldOpen;
      button.setAttribute('aria-expanded', String(shouldOpen));
      if (shouldOpen) palette.querySelector('button').focus();
      return;
    }
    if ('color' in button.dataset) { s.color = button.dataset.color; refresh(id, '.color-trigger'); return; }
    closePalettes();
    if (button.classList.contains('quick-style-trigger')) { s.libraryOpen = !s.libraryOpen; refresh(id, '.quick-style-trigger'); }
    else if ('category' in button.dataset) { s.category = button.dataset.category; refresh(id, `[data-category="${s.category}"][role="tab"]`); }
    else if ('style' in button.dataset) { s.style = button.dataset.style; refresh(id, `[data-style="${s.style}"]`); }
    else if ('field' in button.dataset) { s[button.dataset.field] = button.dataset.value; refresh(id, `[data-field="${button.dataset.field}"][data-value="${button.dataset.value}"]`); }
    else if (button.classList.contains('close-panel')) { s.open = false; refresh(id, '.document-divider'); }
    else if (button.classList.contains('document-divider')) { s.open = true; refresh(id, '[role="tab"][aria-selected="true"]'); }
  });
  document.addEventListener('input', event => {
    const input = event.target;
    if (input.id === 'preview-width') { setPreviewWidth(input.value); return; }
    const section = input.closest('[data-variant]');
    if (!section) return;
    const s = states[section.dataset.variant];
    if (input.type === 'range') {
      s.opacity = Number(input.value);
      section.querySelectorAll('.divide-line').forEach(e => e.style.opacity = s.opacity / 100);
      section.querySelector('output').value = `${s.opacity}%`;
      section.querySelector('.current-setting').textContent = summary(s);
      save();
    } else if (input.type === 'color') {
      s.color = input.value;
      section.querySelectorAll('.render-host').forEach(e => e.style.setProperty('--bc-divider-line-color', s.color));
      section.querySelector('.color-chip')?.style.setProperty('--chip', s.color);
      const text = section.querySelector('.color-trigger span:nth-child(2)');
      if (text) text.textContent = s.color.toUpperCase();
      save();
    }
  });
  document.addEventListener('change', event => {
    if (event.target.type === 'color') refresh(event.target.closest('[data-variant]').dataset.variant, '.color-trigger');
    if (event.target.dataset.quickField) {
      const id = event.target.closest('[data-variant]').dataset.variant;
      const field = event.target.dataset.quickField;
      states[id][field] = event.target.value;
      refresh(id, `[data-quick-field="${field}"]`);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      const section = event.target.closest('[data-variant]');
      if (section?.querySelector('.color-popover:not([hidden])')) { closePalettes(); section.querySelector('.color-trigger').focus(); }
      else if (section?.dataset.variant === 'd' && states.d.libraryOpen) { states.d.libraryOpen = false; refresh('d', '.quick-style-trigger'); }
      else if (section) { states[section.dataset.variant].open = false; refresh(section.dataset.variant, '.document-divider'); }
      return;
    }
    const tab = event.target.closest('[role="tab"]');
    if (tab && ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const tabs = [...tab.parentElement.querySelectorAll('[role="tab"]')];
      const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1;
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (tabs.indexOf(tab) + direction + tabs.length) % tabs.length;
      tabs[index].click();
    }
  });
  render();
})();
