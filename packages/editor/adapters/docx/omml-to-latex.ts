import {xmlAttr, xmlChild, xmlChildren, xmlTextContent, type XmlElement} from './xml-parser';

const SYMBOL_TO_LATEX: Readonly<Record<string, string>> = {
  'α': '\\alpha ',
  'β': '\\beta ',
  'γ': '\\gamma ',
  'δ': '\\delta ',
  'ε': '\\varepsilon ',
  'ϵ': '\\epsilon ',
  'ζ': '\\zeta ',
  'η': '\\eta ',
  'θ': '\\theta ',
  'ι': '\\iota ',
  'κ': '\\kappa ',
  'λ': '\\lambda ',
  'μ': '\\mu ',
  'ν': '\\nu ',
  'ξ': '\\xi ',
  'π': '\\pi ',
  'ρ': '\\rho ',
  'σ': '\\sigma ',
  'τ': '\\tau ',
  'υ': '\\upsilon ',
  'φ': '\\varphi ',
  'ϕ': '\\phi ',
  'χ': '\\chi ',
  'ψ': '\\psi ',
  'ω': '\\omega ',
  'Γ': '\\Gamma ',
  'Δ': '\\Delta ',
  'Θ': '\\Theta ',
  'Λ': '\\Lambda ',
  'Ξ': '\\Xi ',
  'Π': '\\Pi ',
  'Σ': '\\Sigma ',
  'Φ': '\\Phi ',
  'Ψ': '\\Psi ',
  'Ω': '\\Omega ',
  '×': '\\times ',
  '÷': '\\div ',
  '±': '\\pm ',
  '∓': '\\mp ',
  '·': '\\cdot ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\ne ',
  '≈': '\\approx ',
  '≡': '\\equiv ',
  '∞': '\\infty ',
  '∂': '\\partial ',
  '∇': '\\nabla ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '⊂': '\\subset ',
  '⊆': '\\subseteq ',
  '∪': '\\cup ',
  '∩': '\\cap ',
  '→': '\\to ',
  '←': '\\leftarrow ',
  '⇒': '\\Rightarrow ',
  '⇔': '\\Leftrightarrow ',
  '∀': '\\forall ',
  '∃': '\\exists ',
  '∑': '\\sum ',
  '∏': '\\prod ',
  '∫': '\\int ',
  '∬': '\\iint ',
  '∮': '\\oint ',
  '√': '\\sqrt ',
  '°': '^\\circ ',
  '…': '\\dots ',
  '⋯': '\\cdots ',
};

const NARY_OPERATORS: Readonly<Record<string, string>> = {
  '∑': '\\sum',
  '∏': '\\prod',
  '∐': '\\coprod',
  '∫': '\\int',
  '∬': '\\iint',
  '∭': '\\iiint',
  '∮': '\\oint',
  '⋃': '\\bigcup',
  '⋂': '\\bigcap',
};

const ACCENT_COMMANDS: Readonly<Record<string, string>> = {
  '\u0302': '\\hat',
  '^': '\\hat',
  '\u0303': '\\tilde',
  '~': '\\tilde',
  '\u0304': '\\bar',
  '\u00af': '\\bar',
  '\u20d7': '\\vec',
  '→': '\\vec',
  '\u0307': '\\dot',
  '\u0308': '\\ddot',
  '\u0301': '\\acute',
  '\u0300': '\\grave',
};

const KNOWN_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
  'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'mod',
]);

function escapeMathText(text: string): string {
  let out = '';
  for (const ch of text) {
    if (ch in SYMBOL_TO_LATEX) {
      out += SYMBOL_TO_LATEX[ch];
    } else if (ch === '{' || ch === '}' || ch === '%' || ch === '#') {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function wrapBrace(expr: string): string {
  const trimmed = expr.trim();
  return `{${trimmed}}`;
}

function delimiterToLatex(ch: string, isLeft: boolean): string {
  if (!ch) return '.';
  if (ch === '{' || ch === '}') return `\\${ch}`;
  if (ch === '|' || ch === '‖') return ch === '‖' ? '\\|' : '|';
  if (ch === '⟨' || ch === '〈') return '\\langle';
  if (ch === '⟩' || ch === '〉') return '\\rangle';
  if (ch === '⌊') return '\\lfloor';
  if (ch === '⌋') return '\\rfloor';
  if (ch === '⌈') return '\\lceil';
  if (ch === '⌉') return '\\rceil';
  if (ch === '(' || ch === ')' || ch === '[' || ch === ']') return ch;
  return isLeft ? '(' : ')';
}

function convertChildren(parent: XmlElement | undefined): string {
  if (!parent) return '';
  return xmlChildren(parent).map(convertNode).join('');
}

function convertNode(el: XmlElement): string {
  switch (el.localName) {
    case 'oMath':
    case 'oMathPara':
    case 'e':
    case 'num':
    case 'den':
    case 'sub':
    case 'sup':
    case 'deg':
    case 'lim':
    case 'fName':
      return convertChildren(el);

    case 'r': {
      const text = xmlChildren(el, 't').map(t => xmlTextContent(t)).join('');
      return escapeMathText(text);
    }

    case 't':
      return escapeMathText(xmlTextContent(el));

    case 'f': {
      const num = convertChildren(xmlChild(el, 'num'));
      const den = convertChildren(xmlChild(el, 'den'));
      return `\\frac${wrapBrace(num)}${wrapBrace(den)}`;
    }

    case 'sSup': {
      const base = convertChildren(xmlChild(el, 'e'));
      const sup = convertChildren(xmlChild(el, 'sup'));
      return `${wrapBrace(base)}^${wrapBrace(sup)}`;
    }

    case 'sSub': {
      const base = convertChildren(xmlChild(el, 'e'));
      const sub = convertChildren(xmlChild(el, 'sub'));
      return `${wrapBrace(base)}_${wrapBrace(sub)}`;
    }

    case 'sSubSup': {
      const base = convertChildren(xmlChild(el, 'e'));
      const sub = convertChildren(xmlChild(el, 'sub'));
      const sup = convertChildren(xmlChild(el, 'sup'));
      return `${wrapBrace(base)}_${wrapBrace(sub)}^${wrapBrace(sup)}`;
    }

    case 'sPre': {
      const base = convertChildren(xmlChild(el, 'e'));
      const sub = convertChildren(xmlChild(el, 'sub'));
      const sup = convertChildren(xmlChild(el, 'sup'));
      return `{}_${wrapBrace(sub)}^${wrapBrace(sup)}${wrapBrace(base)}`;
    }

    case 'rad': {
      const deg = convertChildren(xmlChild(el, 'deg')).trim();
      const base = convertChildren(xmlChild(el, 'e'));
      return deg ? `\\sqrt[${deg}]${wrapBrace(base)}` : `\\sqrt${wrapBrace(base)}`;
    }

    case 'd': {
      const dPr = xmlChild(el, 'dPr');
      const begChr = xmlAttr(xmlChild(dPr, 'begChr'), 'val') ?? '(';
      const endChr = xmlAttr(xmlChild(dPr, 'endChr'), 'val') ?? ')';
      const sepChr = xmlAttr(xmlChild(dPr, 'sepChr'), 'val') ?? ',';
      const items = xmlChildren(el, 'e').map(convertChildren);
      return `\\left${delimiterToLatex(begChr, true)}${items.join(sepChr)}\\right${delimiterToLatex(endChr, false)}`;
    }

    case 'nary': {
      const naryPr = xmlChild(el, 'naryPr');
      const chr = xmlAttr(xmlChild(naryPr, 'chr'), 'val') ?? '∫';
      const cmd = NARY_OPERATORS[chr] ?? '\\int';
      const sub = convertChildren(xmlChild(el, 'sub')).trim();
      const sup = convertChildren(xmlChild(el, 'sup')).trim();
      const body = convertChildren(xmlChild(el, 'e'));
      let out = cmd;
      if (sub) out += `_${wrapBrace(sub)}`;
      if (sup) out += `^${wrapBrace(sup)}`;
      return `${out} ${body}`;
    }

    case 'func': {
      const nameRaw = convertChildren(xmlChild(el, 'fName')).trim();
      const body = convertChildren(xmlChild(el, 'e'));
      const lower = nameRaw.toLowerCase();
      const fn = KNOWN_FUNCTIONS.has(lower) ? `\\${lower}` : nameRaw;
      return `${fn} ${body}`;
    }

    case 'limLow': {
      const base = convertChildren(xmlChild(el, 'e')).trim();
      const lim = convertChildren(xmlChild(el, 'lim')).trim();
      const fn = KNOWN_FUNCTIONS.has(base.toLowerCase()) ? `\\${base.toLowerCase()}` : base;
      return `${fn}_${wrapBrace(lim)}`;
    }

    case 'limUpp': {
      const base = convertChildren(xmlChild(el, 'e')).trim();
      const lim = convertChildren(xmlChild(el, 'lim')).trim();
      return `\\overset${wrapBrace(lim)}${wrapBrace(base)}`;
    }

    case 'acc': {
      const chr = xmlAttr(xmlChild(xmlChild(el, 'accPr'), 'chr'), 'val') ?? '\u0302';
      const cmd = ACCENT_COMMANDS[chr] ?? '\\hat';
      const body = convertChildren(xmlChild(el, 'e'));
      return `${cmd}${wrapBrace(body)}`;
    }

    case 'bar': {
      const pos = xmlAttr(xmlChild(xmlChild(el, 'barPr'), 'pos'), 'val') ?? 'top';
      const body = convertChildren(xmlChild(el, 'e'));
      return pos === 'bot' ? `\\underline${wrapBrace(body)}` : `\\overline${wrapBrace(body)}`;
    }

    case 'm': {
      const rows = xmlChildren(el, 'mr').map(mr =>
        xmlChildren(mr, 'e').map(convertChildren).join(' & '),
      );
      return `\\begin{matrix}${rows.join(' \\\\ ')}\\end{matrix}`;
    }

    case 'eqArr': {
      const lines = xmlChildren(el, 'e').map(convertChildren);
      return `\\begin{aligned}${lines.join(' \\\\ ')}\\end{aligned}`;
    }

    case 'box':
    case 'borderBox':
    case 'groupChr':
    case 'phant':
      return convertChildren(xmlChild(el, 'e'));

    // Skip metadata-only nodes inside OMML
    case 'rPr':
    case 'fPr':
    case 'dPr':
    case 'radPr':
    case 'naryPr':
    case 'mPr':
    case 'accPr':
    case 'barPr':
    case 'funcPr':
    case 'sSupPr':
    case 'sSubPr':
    case 'sSubSupPr':
    case 'oMathParaPr':
    case 'ctrlPr':
      return '';

    default:
      return convertChildren(el);
  }
}

/**
 * Convert an OOXML `<m:oMath>` or `<m:oMathPara>` element to a best-effort LaTeX string.
 */
export function convertOmmlToLatex(mathEl: XmlElement): string {
  return convertNode(mathEl)
    .replace(/\s{2,}/g, ' ')
    .trim();
}
