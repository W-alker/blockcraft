import { By } from "@angular/platform-browser";
import { TestBed } from "@angular/core/testing";
import { CS_MODAL_DATA } from "@cses/ui/modal";
import { FontSettingsDialogComponent } from "./font-settings-dialog.component";
import { ParagraphSettingsDialogComponent } from "./paragraph-settings-dialog.component";

describe("typography settings dialogs", () => {

    it('段前段后控件统一支持 240pt', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'paragraph-spacing', align: 'left', paragraph: { psb: 200, psa: 12 },
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.spaceBeforeValue).toBe(200);
        const controls = fixture.debugElement.queryAll(By.css('[data-setting-field="paragraph-spacing"] label:not([data-setting-field]) cs-input-number'));
        expect(controls.map(control => control.componentInstance.csMax())).toEqual([240, 240]);
        component.setSpacing('psb', 240);
        component.setSpacing('psa', 200);
        expect(component.buildResult()).toEqual({ patch: { psb: 240, psa: 200 } });
    });
    afterEach(() => TestBed.resetTestingModule());

    it("keeps untouched mixed font fields out of the confirm patch", async () => {
        await TestBed.configureTestingModule({
            imports: [FontSettingsDialogComponent],
            providers: [{
                    provide: CS_MODAL_DATA,
                    useValue: {
                        target: "font-family",
                        typography: { ff: undefined, fs: 1.25, ls: undefined },
                        attrs: {
                            bold: false,
                            italic: false,
                            underline: false,
                            strike: false,
                            code: false,
                        },
                        colors: { color: undefined, backColor: undefined },
                    },
                }],
        }).compileComponents();
        const fixture = TestBed.createComponent(FontSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;

        expect((fixture.nativeElement as HTMLElement).getBoundingClientRect().width)
            .toBeLessThanOrEqual(320);
        expect(fixture.nativeElement.querySelectorAll("cs-select").length).toBe(3);
        expect(fixture.nativeElement.querySelector(".bc_xiahuaxian")).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain("效果");
        expect(fixture.nativeElement.textContent).not.toContain("文字缩放");
        expect(fixture.nativeElement.textContent).toContain("高级");
        expect(component.selectedTab()).toBe(0);
        expect(fixture.nativeElement.textContent).not.toContain("应用到：");
        expect(fixture.nativeElement.textContent).not.toContain("定位：");
        expect(fixture.nativeElement.textContent).not.toContain("恢复默认");
        expect(component.familySelectValue).toBeNull();
        expect(component.scalePercentValue).toBe(125);
        expect(component.spacingInputValue).toBeNull();
        expect(component.buildResult()).toEqual({ typography: {}, attrs: {} });
        component.setFamily("kai");
        component.setFontStyle("bold-italic");

        expect(component.buildResult()).toEqual({
            typography: { ff: "kai" },
            attrs: { "a:bold": true, "a:italic": true, "s:fontWeight": "700" },
        });
        expect(component.fonts.some((font: {
            id: string;
        }) => font.id === "xingkai")).toBe(true);
        component.setFamily("xingkai");
        fixture.detectChanges();
        expect(component.buildResult().typography.ff).toBe("xingkai");
        expect(component.previewFontFamily).toContain("Xingkai SC");
    });

    it("preserves mixed weights until changed and keeps italic independent", async () => {
        await TestBed.configureTestingModule({
            imports: [FontSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'font-size', fontWeight: undefined, typography: { ff: null, fs: null, ls: null },
                        attrs: { bold: false, italic: false, underline: false, strike: false, code: false },
                        colors: { color: null, backColor: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(FontSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.weightSelectValue).toBeNull();
        expect(component.weightPlaceholder).toBe('多种字重');
        component.setFontSize(24);
        expect(component.buildResult().attrs).toEqual({});
        component.setWeight(500);
        component.setFontStyle('italic');
        expect(component.previewFontWeight).toBe('500');
        expect(component.buildResult().attrs).toEqual({ 's:fontWeight': '500', 'a:bold': null, 'a:italic': true });
        component.setWeight(600);
        expect(component.fontStyle()).toBe('bold-italic');
        expect(component.buildResult().attrs['a:bold']).toBe(true);
        component.setFontStyle('italic');
        expect(component.previewFontWeight).toBe('400');
        component.setWeight(component.defaultSelectValue);
        expect(component.buildResult().attrs['s:fontWeight']).toBeNull();
    });

    it("shows inherited font defaults without persisting untouched values", async () => {
        await TestBed.configureTestingModule({
            imports: [FontSettingsDialogComponent],
            providers: [{
                    provide: CS_MODAL_DATA,
                    useValue: {
                        target: "font-scale",
                        typography: { ff: null, fs: null, ls: null },
                        attrs: {
                            bold: false,
                            italic: false,
                            underline: false,
                            strike: false,
                            code: false,
                        },
                        colors: { color: null, backColor: null },
                    },
                }],
        }).compileComponents();
        const fixture = TestBed.createComponent(FontSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;

        expect(component.selectedTab()).toBe(1);
        expect(fixture.nativeElement.textContent).toContain("文字缩放");
        expect(fixture.nativeElement.querySelector('[data-setting-field="font-scale"]')).not.toBeNull();
        expect(component.familySelectValue).toBe(component.defaultSelectValue);
        expect(component.scalePercentValue).toBe(100);
        expect(component.spacingInputValue).toBe(0);
        expect(component.buildResult()).toEqual({ typography: {}, attrs: {} });
    });

    it("keeps pixel and scale drafts separate until confirmation", async () => {
        await TestBed.configureTestingModule({
            imports: [FontSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'font-size', fontSize: 30, typography: { ff: null, fs: 1.5, ls: null },
                        attrs: { bold: false, italic: false, underline: false, strike: false, code: false },
                        colors: { color: null, backColor: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(FontSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.fontSize()).toBe(30);
        expect(component.previewFontSize).toBe('30px');
        expect(component.buildResult()).toEqual({ typography: {}, attrs: {} });
        component.setFontSize(24);
        expect(component.scale()).toBe(1.5);
        expect(component.buildResult()).toEqual({ fontSize: 24, typography: {}, attrs: {} });
        component.setScale(2);
        expect(component.buildResult()).toEqual({ fontSize: 32, typography: { fs: 2 }, attrs: {} });
    });

    it("builds one paragraph patch and preserves explicit zero after-spacing", async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{
                    provide: CS_MODAL_DATA,
                    useValue: {
                        target: "line-height",
                        align: "left",
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                        paragraph: {
                            lh: null,
                            psb: null,
                            psa: null,
                        },
                    },
                }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;

        expect((fixture.nativeElement as HTMLElement).getBoundingClientRect().width)
            .toBeLessThanOrEqual(640);
        expect(fixture.nativeElement.textContent).not.toContain("应用到：");
        expect(fixture.nativeElement.textContent).not.toContain("定位：");
        expect(fixture.nativeElement.querySelector('[data-setting-field="paragraph-align"] cs-select')).not.toBeNull();
        expect(component.spaceBeforeValue).toBe(0);
        expect(component.spaceAfterValue).toBe(7.5);
        expect(component.lineHeightMode()).toBe('default');
        expect(fixture.nativeElement.textContent).not.toContain("应用范围");
        expect(fixture.nativeElement.textContent).not.toContain("恢复默认");
        expect(fixture.nativeElement.querySelector('[data-setting-field="first-line-indent"]')).not.toBeNull();
        expect(component.buildResult()).toEqual({ patch: {} });
        component.setSpacing("psb", 12);
        component.setSpacing("psa", 0);
        component.setLineHeight(1.75);

        expect(component.buildResult()).toEqual({
            patch: { lh: 1.75, psb: 12, psa: 0 },
        });
    });

    it('shows only spacing for a non-editable block', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'paragraph-spacing', align: 'left', allowTextSettings: false,
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                        paragraph: { psb: 6, psa: 12 },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;

        expect(fixture.nativeElement.querySelector('[data-setting-field="paragraph-align"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-setting-field="line-height"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-setting-field="first-line-indent"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-setting-field="paragraph-spacing"]')).not.toBeNull();
        component.setSpacing('psb', 8);
        component.setLineHeight(2);
        component.setAlign('center');
        expect(component.buildResult()).toEqual({ patch: { psb: 8 } });
    });

    it('hides first-line indent for list-only selections while keeping alignment, line height and spacing', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'paragraph-align', align: 'left', allowTextSettings: true, allowFirstLineIndent: false,
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                        paragraph: { fli: undefined, lh: null, psb: 6, psa: 12 },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;

        expect(fixture.nativeElement.querySelector('[data-setting-field="paragraph-align"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-setting-field="line-height"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-setting-field="paragraph-spacing"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-setting-field="first-line-indent"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('.bc-paragraph-text').style.textIndent).toBe('0em');

        component.setIndentMode('first-line');
        component.setIndent(2);
        component.setLineHeight(1.75);
        expect(component.buildResult()).toEqual({ patch: { lh: 1.75 } });
    });
    it('previews both justified modes and clears last-line expansion when switching back', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'paragraph-align', align: 'distributed', paragraph: {},
                        defaults: { lineHeight: 1.5, spaceAfter: 0 },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        const component = fixture.componentInstance as any;
        fixture.detectChanges();
        const preview = fixture.nativeElement.querySelector('.bc-focus-paragraph') as HTMLElement;
        expect(preview.style.textAlignLast).toBe('justify');
        expect(component.buildResult()).toEqual({ patch: {} });
        component.setAlign('justify');
        fixture.detectChanges();
        expect(preview.style.textAlignLast).toBe('auto');
        expect(component.buildResult()).toEqual({ patch: { textAlign: 'justify' } });
        component.setAlign('left');
        fixture.detectChanges();
        expect(preview.style.textAlign).toBe('left');
        expect(preview.style.textAlignLast).toBe('auto');
        expect(component.buildResult()).toEqual({ patch: { textAlign: null } });
    });

    it('keeps decoration untouched until edited and shows controls for the selected edge', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'paragraph-align', align: 'left', allowDecoration: true,
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 }, paragraph: {},
                        decoration: { position: 'after', after: '40px' },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.buildResult()).toEqual({ patch: {} });
        expect(fixture.nativeElement.textContent).toContain('后侧长度');
        expect(fixture.nativeElement.textContent).not.toContain('前侧长度');
        expect(fixture.nativeElement.textContent).not.toContain('上下线宽度');
        component.setDecoration('position', 'above');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('上下线宽度');
        expect(fixture.nativeElement.textContent).not.toContain('垂直对齐');
        component.setDecoration('position', 'none');
        expect(component.buildResult()).toEqual({ patch: { decoration: null } });
    });

    it('保留混合缩进，预览并仅提交用户修改的字符数', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'first-line-indent', align: 'left',
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                        paragraph: { fli: undefined, lh: null, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.indentMode()).toBeNull();
        expect(component.indentValue).toBeNull();
        component.setSpacing('psa', 8);
        expect(component.buildResult()).toEqual({ patch: { psa: 8 } });
        component.setIndentMode('first-line');
        expect(component.buildResult().patch.fli).toBe(2);
        component.setIndent(2.5);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.bc-paragraph-text').style.textIndent).toBe('2.5em');
        expect(component.buildResult().patch.fli).toBe(2.5);
        for (const invalid of [null, -1, 21, 'broken'])
            component.setIndent(invalid);
        expect(component.buildResult().patch.fli).toBe(2.5);
        component.setIndentMode('none');
        expect(component.buildResult().patch.fli).toBeNull();
    });

    it('支持悬挂缩进模式切换、实时预览与首行缩进互斥清除', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'first-line-indent', align: 'left',
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                        paragraph: { fli: 2, hi: null, lh: null, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.indentMode()).toBe('first-line');
        expect(component.indentValue).toBe(2);

        component.setIndentMode('hanging');
        fixture.detectChanges();
        const previewText = fixture.nativeElement.querySelector('.bc-paragraph-text') as HTMLElement;
        expect(previewText.style.textIndent).toBe('-2em');
        expect(previewText.style.paddingInlineStart).toBe('2em');
        expect(previewText.hasAttribute('data-bc-hanging-indent')).toBe(true);
        expect(component.buildResult()).toEqual({ patch: { hi: 2, fli: null } });

        component.setIndent(3.5);
        fixture.detectChanges();
        expect(component.indentMode()).toBe('hanging');
        expect(previewText.style.textIndent).toBe('-3.5em');
        expect(previewText.style.paddingInlineStart).toBe('3.5em');
        expect(component.buildResult()).toEqual({ patch: { hi: 3.5, fli: null } });

        component.setIndent(0);
        fixture.detectChanges();
        expect(component.indentMode()).toBe('none');
        expect(previewText.style.textIndent).toBe('0em');
        expect(previewText.style.paddingInlineStart).toBe('');
        expect(component.buildResult()).toEqual({ patch: { fli: null } });
    });

    it('回显已有悬挂缩进并在切回首行缩进或无缩进时清理 hi', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'first-line-indent', align: 'left',
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                        paragraph: { fli: null, hi: 2.5, lh: null, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.indentMode()).toBe('hanging');
        expect(component.indentValue).toBe(2.5);
        expect(component.buildResult()).toEqual({ patch: {} });

        component.setIndentMode('first-line');
        expect(component.buildResult()).toEqual({ patch: { fli: 2.5, hi: null } });

        component.setIndentMode('none');
        expect(component.buildResult()).toEqual({ patch: { hi: null } });
    });
    it('段落设置移除方向入口，页签切换仍保留缩进草稿和对齐', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'paragraph-align', align: 'right', allowDecoration: true,
                        defaults: { lineHeight: 1.5, spaceAfter: 7.5 },
                        paragraph: { fli: null, lh: null, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(fixture.nativeElement.querySelector('[data-setting-field="paragraph-direction"]')).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain('文字方向');
        expect(component.buildResult()).toEqual({ patch: {} });
        component.setIndent(2.5);
        component.selectTab('decoration');
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('#bc-paragraph-spacing-panel').hidden).toBe(true);
        expect(fixture.nativeElement.querySelector('#bc-paragraph-decoration-panel').hidden).toBe(false);
        component.selectTab('spacing');
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.bc-paragraph-text').style.textIndent).toBe('2.5em');
        expect(fixture.nativeElement.querySelector('.bc-paragraph-text').hasAttribute('dir')).toBe(false);
        expect(fixture.nativeElement.querySelector('.bc-focus-paragraph').style.textAlign).toBe('right');
        expect(component.buildResult()).toEqual({ patch: { fli: 2.5 } });
    });

    it('行距类型与数值共用 lh，未修改默认值不会写入，多倍行距可自定义', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'line-height', align: 'left',
                        defaults: { lineHeight: 1.6, spaceAfter: 7.5 },
                        paragraph: { lh: null, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.lineHeightMode()).toBe('default');
        expect(component.lineHeightAmount).toBe(1.6);
        expect(component.buildResult()).toEqual({ patch: {} });
        component.setLineHeightMode('double');
        expect(component.buildResult()).toEqual({ patch: { lh: 2 } });
        component.setLineHeightMode('multiple');
        component.setLineHeightAmount(1.85);
        expect(component.lineHeightMode()).toBe('multiple');
        expect(component.buildResult()).toEqual({ patch: { lh: 1.85 } });
        component.setLineHeightMode('default');
        expect(component.buildResult()).toEqual({ patch: { lh: null } });
    });

    it('支持固定值行距设置、预览、单位切换及与倍数行距互斥清理', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'line-height', align: 'left',
                        defaults: { lineHeight: 1.5, fixedLineHeight: 18, spaceAfter: 7.5 },
                        paragraph: { lh: 2, lhf: null, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.lineHeightMode()).toBe('double');
        expect(component.buildResult()).toEqual({ patch: {} });

        component.setLineHeightMode('fixed');
        fixture.detectChanges();
        expect(component.lineHeightMode()).toBe('fixed');
        // 2x of 16px = 32px = 24pt
        expect(component.lineHeightAmount).toBe(24);
        expect(fixture.nativeElement.querySelector('[data-setting-field="line-height-amount"]').textContent).toContain('pt');
        expect(fixture.nativeElement.querySelector('.bc-focus-paragraph').style.lineHeight).toBe('24pt');
        expect(component.buildResult()).toEqual({ patch: { lhf: 24, lh: null } });

        component.setLineHeightAmount(28);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.bc-focus-paragraph').style.lineHeight).toBe('28pt');
        expect(component.buildResult()).toEqual({ patch: { lhf: 28, lh: null } });

        // Values below the dialog 6pt floor are rejected
        component.setLineHeightAmount(4);
        expect(component.lineHeightAmount).toBe(28);
        expect(component.buildResult()).toEqual({ patch: { lhf: 28, lh: null } });

        // Clearing the input and blurring restores the displayed value to match preview and submit
        const amountInput = fixture.nativeElement.querySelector('[data-setting-field="line-height-amount"] input') as HTMLInputElement;
        amountInput.value = '';
        amountInput.dispatchEvent(new Event('input'));
        amountInput.dispatchEvent(new Event('blur'));
        fixture.detectChanges();
        expect(amountInput.value).toBe('28');
        expect(component.buildResult()).toEqual({ patch: { lhf: 28, lh: null } });
    });

    it('回显已有固定值行距并在切回倍数或默认时清理 lhf', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'line-height-amount', align: 'left',
                        defaults: { lineHeight: 1.5, fixedLineHeight: 18, spaceAfter: 7.5 },
                        paragraph: { lh: null, lhf: 28, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.lineHeightMode()).toBe('fixed');
        expect(component.lineHeightAmount).toBe(28);
        expect(component.buildResult()).toEqual({ patch: {} });

        component.setLineHeightMode('one-half');
        expect(component.buildResult()).toEqual({ patch: { lh: 1.5, lhf: null } });

        component.setLineHeightMode('default');
        expect(component.buildResult()).toEqual({ patch: { lh: null, lhf: null } });
    });

    it('从工具栏固定值入口打开时自动切换为固定值并标记变更', async () => {
        await TestBed.configureTestingModule({
            imports: [ParagraphSettingsDialogComponent],
            providers: [{ provide: CS_MODAL_DATA, useValue: {
                        target: 'line-height-amount', align: 'left',
                        initialLineHeightMode: 'fixed',
                        defaults: { lineHeight: 1.5, fixedLineHeight: 18, spaceAfter: 7.5 },
                        paragraph: { lh: null, lhf: null, psb: null, psa: null },
                    } }],
        }).compileComponents();
        const fixture = TestBed.createComponent(ParagraphSettingsDialogComponent);
        fixture.detectChanges();
        const component = fixture.componentInstance as any;
        expect(component.lineHeightMode()).toBe('fixed');
        expect(component.lineHeightAmount).toBe(18);
        expect(component.buildResult()).toEqual({ patch: { lhf: 18 } });
    });

});
