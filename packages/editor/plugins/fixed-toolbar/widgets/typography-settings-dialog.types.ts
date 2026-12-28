import type {ParagraphDecoration} from '../../../blocks/paragraph-block/decoration'
import type {
  IInlineNodeAttrs,
  IBlockProps,
  TypographyFontFamilyId,
} from "../../../framework";

export type FontSettingsTarget =
  | "font-size"
  | "font-family"
  | "font-scale"
  | "letter-spacing";

export type ParagraphSettingsTarget = "paragraph-align" | "line-height" | "line-height-amount" | "paragraph-spacing" | "first-line-indent";

export interface FontSettingsDialogData {
  target: FontSettingsTarget;
  /** Effective pixels; undefined means mixed. */
  fontSize?: number;
  /** null inherits; undefined means mixed. */
  fontWeight?: number | null;
  typography: {
    ff: TypographyFontFamilyId | null | undefined;
    fs: number | null | undefined;
    ls: number | null | undefined;
  };
  attrs: Readonly<Record<"bold" | "italic" | "underline" | "strike" | "code", boolean>>;
  colors: {
    color: string | null | undefined;
    backColor: string | null | undefined;
  };
}

export interface FontSettingsDialogResult {
  /** Only present when the user edited the actual pixel size. null inherits. */
  fontSize?: number | null;
  typography: Partial<{
    ff: TypographyFontFamilyId | null;
    fs: number | null;
    ls: number | null;
  }>;
  attrs: IInlineNodeAttrs;
}

export interface ParagraphSettingsDialogData {
  decoration?: ParagraphDecoration | null;
  allowDecoration?: boolean;
  allowTextSettings?: boolean;
  allowFirstLineIndent?: boolean;
  initialLineHeightMode?: "fixed";
  target: ParagraphSettingsTarget;
  align: IBlockProps["textAlign"] | "left";
  defaults: {
    /** Resolved document line-height ratio. Display-only until changed. */
    lineHeight: number;
    /** Resolved document line-height in typographic pt. Used when switching to fixed mode. */
    fixedLineHeight?: number;
    /** Resolved document segment gap converted from CSS px to typographic pt. */
    spaceAfter: number;
  };
  paragraph: {
    /** null means none; undefined means mixed. */
    fli?: number | null;
    /** null means none; undefined means mixed. Mutually exclusive with `fli`. */
    hi?: number | null;
    lh: number | null | undefined;
    /** Fixed line-height in typographic pt; null means none, undefined means mixed. Mutually exclusive with `lh`. */
    lhf?: number | null;
    psb: number | null | undefined;
    psa: number | null | undefined;
  };
}

export interface ParagraphSettingsDialogResult {
  patch: {
    fli?: number | null;
    hi?: number | null;
    decoration?: ParagraphDecoration | null;
    textAlign?: IBlockProps["textAlign"] | null;
    lh?: number | null;
    lhf?: number | null;
    psb?: number | null;
    psa?: number | null;
  };
}
