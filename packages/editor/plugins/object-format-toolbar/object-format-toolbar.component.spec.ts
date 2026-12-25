import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { CsColorPickerComponent } from "@cses/ui/color-picker";
import { CsInputNumberComponent } from "@cses/ui/input-number";
import { CsSelectComponent } from "@cses/ui/select";
import { CsSliderComponent } from "@cses/ui/slider";
import { CsSwitchComponent } from "@cses/ui/switch";
import { DEFAULT_OBJECT_EFFECTS, DEFAULT_OBJECT_LINE, DEFAULT_OBJECT_PAINT, DEFAULT_OBJECT_TEXT_FRAME, DEFAULT_OBJECT_TEXT_STYLE, createObjectPaint, type BlockObjectFormatSelectionState, type ObjectFormatPatch, type ObjectPaint, } from "../../framework";
import { ObjectFormatToolbarComponent } from "./object-format-toolbar.component";

const format = {
    width: 240,
    height: 120,
    rotation: 0,
    lockAspectRatio: false,
    shapeType: "rectangle",
    shapeFill: { ...DEFAULT_OBJECT_PAINT },
    shapeOutline: { ...DEFAULT_OBJECT_LINE },
    shapeEffects: {
        shadow: { ...DEFAULT_OBJECT_EFFECTS.shadow },
        glow: { ...DEFAULT_OBJECT_EFFECTS.glow },
    },
    textFrame: {
        ...DEFAULT_OBJECT_TEXT_FRAME,
        margins: [8, 8, 8, 8] as [
            number,
            number,
            number,
            number
        ],
    },
    textStyle: {
        ...DEFAULT_OBJECT_TEXT_STYLE,
        fill: { ...DEFAULT_OBJECT_TEXT_STYLE.fill },
        outline: { ...DEFAULT_OBJECT_TEXT_STYLE.outline },
        effects: {
            shadow: { ...DEFAULT_OBJECT_TEXT_STYLE.effects.shadow },
            glow: { ...DEFAULT_OBJECT_TEXT_STYLE.effects.glow },
        },
    },
};

const state: BlockObjectFormatSelectionState = {
    blockIds: ["shape-1", "shape-2"],
    targets: [
        {
            blockId: "shape-1",
            flavour: "shape",
            capability: {
                kind: "shape",
                features: {
                    geometry: true,
                    shape: true,
                    pictureFill: true,
                    lineArrows: true,
                    textFrame: true,
                    textStyle: "rich-default",
                },
                defaults: format,
                shapeTypes: ["rectangle", "ellipse"],
            },
            format,
            shapeTypes: ["rectangle", "ellipse"],
            readonly: false,
        },
    ],
    features: {
        geometry: true,
        shape: true,
        pictureFill: true,
        lineArrows: true,
        textFrame: true,
        textStyle: "rich-default",
    },
    shapeTypes: ["rectangle", "ellipse"],
    values: {
        width: { mixed: true, value: undefined },
        height: { mixed: false, value: 120 },
        rotation: { mixed: false, value: 0 },
        lockAspectRatio: { mixed: false, value: false },
        shapeType: { mixed: false, value: "rectangle" },
        shapeFill: { mixed: false, value: format.shapeFill },
        shapeOutline: { mixed: false, value: format.shapeOutline },
        shapeEffects: { mixed: false, value: format.shapeEffects },
        textFrame: { mixed: false, value: format.textFrame },
        textStyle: { mixed: false, value: format.textStyle },
    },
    readonlyCount: 1,
};

describe("ObjectFormatToolbarComponent", () => {
    it("cleans effect previews and commits pending sliders on live collapse", () => {
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", state);
        fixture.detectChanges();
        const component = fixture.componentInstance;
        const actions: any[] = [];
        component.action.subscribe(action => actions.push(action));
        component.open("shape");
        component.effectEnabledValue("shadow", true);
        component.fillOpacityValue(45);
        expect(component.hasShapeEffectsDraft).toBe(true);
        component.toolbarState().setCollapsed(true);
        fixture.detectChanges();
        expect(component.activePanel).toBeNull();
        expect(component.hasShapeEffectsDraft).toBe(false);
        expect(actions.some(action => action.name === "patch" && action.patch.shapeFill?.opacity === 0.45)).toBe(true);
        expect(actions.at(-1).name).toBe("restore-preview");
        component.toolbarState().setCollapsed(false);
        fixture.detectChanges();
        expect(component.activePanel).toBeNull();
    });

    it("removes text picture controls for shapes and WordArt while retaining shape picture fill", async () => {
        await TestBed.configureTestingModule({ imports: [ObjectFormatToolbarComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const picture = { ...createObjectPaint("picture"), src: "https://example.com/legacy.png" };
        const style = { ...format.textStyle, fill: picture };
        const wordArt = { ...state.targets[0], capability: { ...state.targets[0].capability, kind: "word-art" as const } };
        const emit = vi.spyOn(fixture.componentInstance.action, "emit").mockReturnValue(undefined);
        fixture.componentInstance.open("text");
        fixture.componentInstance.selectTextSection("text-effects");
        for (const targets of [state.targets, [wordArt], [...state.targets, wordArt]]) {
            fixture.componentRef.setInput("state", {
                ...state, targets,
                values: { ...state.values, textStyle: { mixed: false, value: style } },
            });
            fixture.detectChanges();
            const section = sectionElement(fixture, "text-effects");
            const fillPanel = fixture.debugElement.query(By.css('[data-object-format-section="text-effects"] bc-shape-fill-panel'));
            expect(fillPanel.componentInstance.pictureEnabled()).toBe(false);
            expect(section.querySelector('input[type="url"], [data-object-format-picture-config="text"]')).toBeNull();
            expect(section.textContent).not.toContain("上传文字图片");
            expect(section.textContent).not.toContain("替换文字图片");
            expect(fixture.componentInstance.textStyle.fill).toEqual(picture);
        }
        expect(emit).not.toHaveBeenCalled();
        fixture.componentInstance.paintChangeValue("text", picture);
        expect(emit).not.toHaveBeenCalled();
        fixture.componentInstance.paintChangeValue("text", createObjectPaint("linear-gradient"));
        expect(vi.mocked(emit).mock.lastCall![0]).toEqual({ name: "patch", patch: {
                textStyle: { ...style, fill: createObjectPaint("linear-gradient") },
            } });
        emit.mockClear();
        fixture.componentInstance.open("shape");
        fixture.componentInstance.cdr.markForCheck();
        fixture.detectChanges();
        expect(fixture.debugElement.query(By.css('[data-object-format-section="shape-fill"] bc-shape-fill-panel')).componentInstance.pictureEnabled()).toBe(true);
        fixture.componentInstance.paintChangeValue("shape", picture);
        expect(emit).toHaveBeenCalledWith({ name: "patch", patch: { shapeFill: picture } });
        fixture.destroy();
    });

    it("simplifies text-box fill while retaining text effects, including mixed selections", async () => {
        await TestBed.configureTestingModule({ imports: [ObjectFormatToolbarComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const textBox = { ...state.targets[0], capability: { ...state.targets[0].capability, kind: "text-box" as const } };
        const wordArt = { ...state.targets[0], capability: { ...state.targets[0].capability, kind: "word-art" as const } };
        const emit = vi.spyOn(fixture.componentInstance.action, "emit").mockReturnValue(undefined);
        fixture.componentRef.setInput("state", { ...state, targets: [textBox] });
        fixture.componentInstance.open("text");
        fixture.componentInstance.selectTextSection("text-effects");
        fixture.detectChanges();
        await fixture.whenStable();
        for (const targets of [[textBox], [textBox, textBox], [textBox, wordArt]]) {
            fixture.componentRef.setInput("state", { ...state, targets });
            fixture.detectChanges();
            const section = sectionElement(fixture, "text-effects");
            expect(section.hidden).toBe(false);
            expect(section.textContent).toContain("字体颜色");
            expect(section.textContent).toContain("字体不透明度");
            expect(section.querySelectorAll("cs-color-picker").length).toBe(1);
            expect(section.querySelectorAll("cs-slider").length).toBe(1);
            expect(section.querySelector("bc-shape-fill-panel, input[type=url]")).toBeNull();
            expect(section.querySelectorAll("cs-switch").length).toBe(3);
            expect(section.querySelector("cs-select")).not.toBeNull();
            expect(section.textContent).toContain("文字阴影");
            expect(section.textContent).toContain("文字轮廓");
            expect(section.textContent).toContain("文字发光");
            expect(getComputedStyle(section).display).not.toBe("none");
        }
        expect(emit).not.toHaveBeenCalled();
        for (const targets of [state.targets, [wordArt]]) {
            fixture.componentRef.setInput("state", { ...state, targets });
            fixture.detectChanges();
            const section = sectionElement(fixture, "text-effects");
            expect(section.querySelector("bc-shape-fill-panel")).not.toBeNull();
            expect(section.textContent).toContain("文字轮廓");
            expect(section.textContent).toContain("文字阴影");
        }
        fixture.destroy();
    });

    it("preserves legacy text paints until edited and commits opacity through the slider", async () => {
        await TestBed.configureTestingModule({ imports: [ObjectFormatToolbarComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const textBox = { ...state.targets[0], capability: { ...state.targets[0].capability, kind: "text-box" as const } };
        const setFill = (fill: ObjectPaint) => {
            fixture.componentRef.setInput("state", {
                ...state, targets: [textBox],
                values: { ...state.values, textStyle: { mixed: false, value: { ...format.textStyle, fill } } },
            });
            fixture.detectChanges();
        };
        const emit = vi.spyOn(fixture.componentInstance.action, "emit").mockReturnValue(undefined);
        fixture.componentInstance.open("text");
        fixture.componentInstance.selectTextSection("text-effects");
        const gradient = { ...createObjectPaint("linear-gradient"), opacity: 0.7 };
        setFill(gradient);
        await fixture.whenStable();
        expect(emit).not.toHaveBeenCalled();
        const section = fixture.debugElement.query(By.css('[data-object-format-section="text-effects"]'));
        const slider = section.query(By.directive(CsSliderComponent));
        expect(slider.componentInstance.csValue()).toBe(70);
        slider.triggerEventHandler("csValueChange", 65);
        expect(emit).toHaveBeenCalledWith({ name: "preview", patch: {
                textStyle: { ...format.textStyle, fill: { ...gradient, opacity: 0.65 } },
            } });
        slider.triggerEventHandler("keyup", new KeyboardEvent("keyup", { key: "ArrowRight" }));
        expect(vi.mocked(emit).mock.lastCall![0]).toEqual({ name: "patch", patch: {
                textStyle: { ...format.textStyle, fill: { ...gradient, opacity: 0.65 } },
            } });
        section.query(By.directive(CsColorPickerComponent)).triggerEventHandler("csChangeComplete", { value: "#123456" });
        expect(vi.mocked(emit).mock.lastCall![0]).toEqual({ name: "patch", patch: {
                textStyle: { ...format.textStyle, fill: { type: "solid", color: "#123456", opacity: 0.7 } },
            }, textColor: '#123456' });
        setFill({ type: "none" });
        slider.triggerEventHandler("csValueChange", 100);
        slider.triggerEventHandler("pointerup", new Event("pointerup"));
        const restored = vi.mocked(emit).mock.lastCall![0];
        expect(restored).toEqual({ name: "patch", patch: {
                textStyle: { ...format.textStyle, fill: { type: "solid", color: "#0F172A", opacity: 1 } },
            } });
        slider.triggerEventHandler("csValueChange", 0);
        slider.triggerEventHandler("focusout", new Event("focusout"));
        expect(vi.mocked(emit).mock.lastCall![0]).toEqual({ name: "patch", patch: {
                textStyle: { ...format.textStyle, fill: { type: "solid", color: "#0F172A", opacity: 0 } },
            } });
        fixture.destroy();
    });

    it("switches content fitting directly from the rail only for supported, consistent text frames", () => {
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const component = fixture.componentInstance;
        const target = { ...state.targets[0], capability: { ...state.targets[0].capability, kind: "text-box" as const } };
        const textBoxState = { ...state, targets: [target] };
        fixture.componentRef.setInput("state", textBoxState);
        const emit = vi.spyOn(component.action, "emit").mockReturnValue(undefined);
        fixture.detectChanges();
        const element: HTMLElement = fixture.nativeElement;
        const rail = element.querySelector(".object-format__rail")!;
        const auto = rail.querySelector<HTMLButtonElement>('[aria-label="恢复内容自适应"]')!;
        expect(auto.querySelector(".bc_size-fixed")).not.toBeNull();
        auto.click();
        expect(emit).toHaveBeenCalledWith({ name: "patch", patch: { textFrame: { ...format.textFrame, autoFit: "resize-shape" } } });
        expect(element.querySelector(".object-format__panel")).toBeNull();

        const fittedFrame = { ...format.textFrame, autoFit: "resize-shape" as const };
        fixture.componentRef.setInput("state", { ...textBoxState,
            targets: [{ ...target, format: { ...format, textFrame: fittedFrame } }],
            values: { ...state.values, textFrame: { mixed: false, value: fittedFrame } },
        });
        fixture.detectChanges();
        const fixed = rail.querySelector<HTMLButtonElement>('[aria-label="切换为固定尺寸"]')!;
        expect(fixed.querySelector(".bc_size-auto")).not.toBeNull();
        fixed.click();
        expect(emit).toHaveBeenCalledWith({ name: "patch", patch: { textFrame: { ...format.textFrame, autoFit: "none" } } });

        component.open("text");
        fixture.detectChanges();
        expect(element.querySelector(".object-format__panel")!.textContent).not.toContain("尺寸适应");
        fixture.componentRef.setInput("state", state);
        fixture.detectChanges();
        expect(rail.querySelector('[aria-label="恢复内容自适应"]')).not.toBeNull();
        expect(component.supportsContentAutoFit).toBe(true);
        for (const unsupported of [
            { ...state, targets: state.targets.map(target => ({ ...target, format: { ...target.format, textFrame: undefined } })) },
            { ...state, targets: state.targets.map(target => ({ ...target, format: { ...target.format,
                        textFrame: { ...format.textFrame, direction: "rotate-90" as const } } })) },
            { ...textBoxState, values: { ...state.values, textFrame: { mixed: true, value: undefined } } },
        ]) {
            fixture.componentRef.setInput("state", unsupported);
            fixture.detectChanges();
            expect(rail.querySelector(".bc_size-fixed, .bc_size-auto")).toBeNull();
            expect(component.supportsContentAutoFit).toBe(false);
        }
        fixture.destroy();
    });

    it("keeps shape switching for text boxes and removes it when selection includes shapes", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const textBoxTarget = {
            ...state.targets[0],
            blockId: "text-box-1",
            flavour: "text-box",
            capability: { ...state.targets[0].capability, kind: "text-box" as const },
        };
        const textBoxState = { ...state, blockIds: [textBoxTarget.blockId], targets: [textBoxTarget] };
        const action = vi.spyOn(fixture.componentInstance.action, "emit").mockReturnValue(undefined);
        fixture.componentRef.setInput("state", textBoxState);
        fixture.componentInstance.open("shape");
        fixture.detectChanges();
        await fixture.whenStable();
        const tabs = () => fixture.nativeElement.querySelector("cs-segmented").textContent.replace(/\s/g, "");
        expect(tabs()).toBe("填充轮廓形状效果");
        fixture.componentInstance.selectShapeSection("shape-type");
        fixture.detectChanges();
        expect(sectionElement(fixture, "shape-type").hidden).toBe(false);
        fixture.componentInstance.shapeTypeChangeValue("ellipse");
        expect(action).toHaveBeenCalledWith({ name: "patch", patch: { shapeType: "ellipse" } });

        action.mockClear();
        fixture.componentRef.setInput("state", {
            ...textBoxState,
            blockIds: [textBoxTarget.blockId, "text-box-2"],
            targets: [textBoxTarget, { ...textBoxTarget, blockId: "text-box-2" }],
            values: { ...state.values, textFrame: { mixed: true, value: undefined } },
        });
        fixture.detectChanges();
        await fixture.whenStable();
        expect(tabs()).toBe("填充轮廓形状效果");
        expect(fixture.componentInstance.supportsContentAutoFit).toBe(false);
        fixture.componentInstance.shapeTypeChangeValue("rectangle");
        expect(action).toHaveBeenCalledWith({ name: "patch", patch: { shapeType: "rectangle" } });

        for (const targets of [state.targets, [...state.targets, textBoxTarget]]) {
            action.mockClear();
            fixture.componentRef.setInput("state", {
                ...state, targets, blockIds: targets.map(target => target.blockId),
            });
            fixture.detectChanges();
            await fixture.whenStable();
            expect(tabs()).toBe("填充轮廓效果");
            expect(sectionElement(fixture, "shape-type")).toBeNull();
            expect(sectionElement(fixture, "shape-fill").hidden).toBe(false);
            fixture.componentInstance.selectShapeSection("shape-type");
            fixture.componentInstance.shapeTypeChangeValue("rectangle");
            expect(action).not.toHaveBeenCalled();
        }
    });

    it("shows the default 1px outline in the actual numeric input", async () => {
        await TestBed.configureTestingModule({ imports: [ObjectFormatToolbarComponent] }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput('state', state);
        fixture.componentInstance.open('shape');
        fixture.detectChanges();
        await fixture.whenStable();
        const input = sectionElement(fixture, 'shape-outline').querySelector<HTMLInputElement>('cs-input-number input')!;
        expect(input.value).toBe('1');
        expect(fixture.componentInstance.shapeOutline.width).toBe(1);
    });

    it("shows compact numeric values without writing on focus and blur", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const effects = {
            shadow: {
                ...format.shapeEffects.shadow,
                enabled: true,
                blur: 2.4000000000000004,
                angle: 60.94539590092286,
                distance: 4.94190246763776,
            },
            glow: { ...format.shapeEffects.glow, enabled: true, radius: 3.3333333333333 },
        };
        const fill = { ...createObjectPaint("linear-gradient"), angle: 135.123456789 };
        const textStyle = {
            ...format.textStyle,
            fontSize: 48.00000000000001,
            letterSpacingEm: -0.123456789,
            lineHeight: 1.2000000000000002,
            fill,
            outline: { type: "line" as const, color: "#000000", width: 1.2000000000000002 },
            effects,
        };
        const testState = {
            ...state,
            values: {
                ...state.values,
                shapeFill: { mixed: false, value: fill },
                shapeOutline: { mixed: false, value: { ...format.shapeOutline, width: 1.2000000000000002 } },
                shapeEffects: { mixed: false, value: effects },
                textFrame: { mixed: false, value: { ...format.textFrame, margins: [8.123456789, 0, 10, 8.5] } },
                textStyle: { mixed: false, value: textStyle },
            },
        };
        const original = JSON.stringify(testState);
        fixture.componentRef.setInput("state", testState);
        const action = vi.spyOn(fixture.componentInstance.action, "emit").mockReturnValue(undefined);
        const valuesIn = (section: string) => Array.from(sectionElement(fixture, section).querySelectorAll<HTMLInputElement>("cs-input-number input"));

        for (const panel of ["shape", "text"] as const) {
            fixture.componentInstance.open(panel);
            fixture.componentInstance.cdr.markForCheck();
            fixture.detectChanges();
            await fixture.whenStable();
            const expected = panel === "shape"
                ? { "shape-fill": ["135"], "shape-outline": ["1.25"], "shape-effects": ["2", "61", "5", "3"] }
                : { "text-frame": ["8", "0", "10", "9"], "text-typography": ["48", "-0.12", "1.2"], "text-effects": ["135", "1.25", "2", "61", "5", "3"] };
            for (const [section, values] of Object.entries(expected)) {
                const inputs = valuesIn(section);
                expect(inputs.map(input => input.value), section).toEqual(values);
                for (const input of inputs) {
                    input.dispatchEvent(new FocusEvent("focus"));
                    input.dispatchEvent(new FocusEvent("blur"));
                }
            }
            fixture.detectChanges();
            expect(action).not.toHaveBeenCalled();
            expect(JSON.stringify(testState)).toBe(original);
        }

        const outline = valuesIn("text-effects")[1];
        outline.value = "1.3";
        outline.dispatchEvent(new Event("input", { bubbles: true }));
        fixture.detectChanges();
        outline.dispatchEvent(new FocusEvent("blur"));
        fixture.detectChanges();
        expect(outline.value).toBe("1.25");
        expect(action).not.toHaveBeenCalled();
        outline.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
        fixture.detectChanges();
        expect(outline.value).toBe("1.5");
        expect(action).toHaveBeenCalledTimes(1);
        expect(action).toHaveBeenCalledWith({
            name: "patch",
            patch: { textStyle: { ...textStyle, outline: { ...textStyle.outline, width: 1.5 } } },
        });
        action.mockClear();
        const angle = valuesIn("text-effects")[3];
        angle.value = "-25.4";
        angle.dispatchEvent(new Event("input", { bubbles: true }));
        angle.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        fixture.detectChanges();
        expect(angle.value).toBe("-25");
        const changedStyle = { ...textStyle, effects: { shadow: { ...effects.shadow, angle: -25, blur: 2, distance: 5 }, glow: { ...effects.glow, radius: 3 } } };
        expect(action).toHaveBeenCalledTimes(1);
        expect(action).toHaveBeenCalledWith({ name: "preview", patch: { textStyle: changedStyle } });
        fixture.componentInstance.applyTextEffects();
        expect(vi.mocked(action).mock.lastCall![0]).toEqual({ name: "patch", patch: { textStyle: changedStyle } });
    });

    it("fits gradient controls to the available width with and without vertical scrolling", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const textStyle = {
            ...format.textStyle,
            fill: createObjectPaint("linear-gradient"),
        };
        fixture.componentRef.setInput("state", {
            ...state,
            values: { ...state.values, textStyle: { mixed: false, value: textStyle } },
        });
        fixture.componentInstance.activePanel = "text";
        fixture.componentInstance.selectTextSection("text-effects");
        fixture.detectChanges();
        await fixture.whenStable();
        const panel: HTMLElement = fixture.nativeElement.querySelector(".object-format__panel");
        const scroll: HTMLElement = panel.querySelector(".object-format__scroll")!;
        panel.style.maxHeight = "none";
        for (const height of ["280px", "2000px"]) {
            panel.style.height = height;
            expect(scroll.scrollHeight > scroll.clientHeight).toBe(height === "280px");
            expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
            const edge = scroll.getBoundingClientRect().left + scroll.clientWidth;
            const controls = Array.from(scroll.querySelectorAll<HTMLElement>("cs-switch button, cs-slider, cs-input-number, .shape-fill-panel__presets")).filter(control => control.getBoundingClientRect().width > 0);
            expect(controls.length).toBeGreaterThanOrEqual(3);
            for (const control of controls) {
                expect(control.getBoundingClientRect().right, `${height}: ${control.tagName}`).toBeLessThanOrEqual(edge + 0.5);
            }
            const presets = scroll.querySelector<HTMLElement>(".shape-fill-panel__presets")!;
            expect(Math.abs(presets.getBoundingClientRect().right - edge)).toBeLessThan(1);
        }
    });

    it("keeps one panel shell and one scroll owner while switching Word-style groups", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", state);
        fixture.componentRef.setInput("side", "left");
        fixture.componentRef.setInput("activeLayout", "under");
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector(".object-format--left")).not.toBeNull();
        expect(fixture.nativeElement.querySelector(".object-format__panel")).toBeNull();

        expect(fixture.nativeElement.querySelector('[aria-label="大小与属性"]')).toBeNull();

        fixture.componentInstance.open("shape");
        fixture.componentInstance.cdr.markForCheck();
        fixture.detectChanges();
        const shell = fixture.nativeElement.querySelector(".object-format__panel");
        expect(shell.querySelector("header")).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain("设置形状格式");
        expect(fixture.nativeElement.textContent).not.toContain("填充、轮廓与更多选项");
        expect(fixture.nativeElement.querySelectorAll(".object-format__scroll").length).toBe(1);
        expect(fixture.nativeElement.textContent).toContain("1 个锁定对象会被跳过");
        expect(fixture.nativeElement.textContent).not.toContain("更改形状");
        expect(sectionElement(fixture, "shape-type")).toBeNull();
        expect(sectionElement(fixture, "shape-fill").hidden).toBe(false);
        expect(sectionElement(fixture, "shape-outline").hidden).toBe(true);
        expect(sectionElement(fixture, "shape-effects").hidden).toBe(true);
        expect(sectionBody(fixture, "shape-fill")).not.toBeNull();
        expect(sectionBody(fixture, "shape-outline")).not.toBeNull();
        expect(sectionBody(fixture, "shape-effects")).not.toBeNull();
        expect(fixture.debugElement.query(By.directive(CsSelectComponent))).not.toBeNull();
        expect(fixture.debugElement.query(By.directive(CsColorPickerComponent))).not.toBeNull();
        expect(fixture.nativeElement.querySelector("bc-shape-fill-panel")).not.toBeNull();
        expect(fixture.debugElement.query(By.directive(CsSliderComponent))).not.toBeNull();
        expect(fixture.debugElement.query(By.directive(CsSwitchComponent))).not.toBeNull();
        expect(fixture.nativeElement.querySelector("button[cs-button]")).not.toBeNull();

        fixture.componentInstance.selectShapeSection("shape-outline");
        fixture.detectChanges();
        expect(sectionElement(fixture, "shape-outline").hidden).toBe(false);
        expect(sectionElement(fixture, "shape-fill").hidden).toBe(true);

        fixture.componentInstance.open("text");
        fixture.componentInstance.cdr.markForCheck();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector(".object-format__panel")).toBe(shell);
        expect(fixture.nativeElement.querySelectorAll(".object-format__scroll").length).toBe(1);
        expect(sectionBody(fixture, "text-frame")).not.toBeNull();
        const marginLabels: NodeListOf<HTMLElement> = fixture.nativeElement.querySelectorAll(".object-format__margin-grid > label");
        expect(marginLabels.length).toBe(4);
        expect(Array.from(marginLabels).every((label) => label.querySelector(".object-format__margin-input"))).toBe(true);
        expect(sectionElement(fixture, "text-frame").hidden).toBe(false);
        expect(sectionElement(fixture, "text-typography").hidden).toBe(true);
        expect(sectionElement(fixture, "text-effects").hidden).toBe(true);
        fixture.componentInstance.selectTextSection("text-typography");
        fixture.detectChanges();
        const fontSelect = fixture.nativeElement.querySelector('[data-object-format-section="text-typography"] cs-select');
        expect(fontSelect).not.toBeNull();
        expect(fixture.componentInstance.fontOptions.some(font => font.value === 'xingkai' && font.label === '行楷')).toBe(true);
        expect(sectionElement(fixture, "text-frame").hidden).toBe(true);
        expect(sectionElement(fixture, "text-typography").hidden).toBe(false);
        expect(fixture.nativeElement.textContent).not.toContain("框内换行");
        expect(fixture.nativeElement.textContent).not.toContain("文字随对象旋转");
        expect(fixture.nativeElement.textContent).not.toContain("随文字增高");
        expect(fixture.nativeElement.textContent).not.toContain("重置");
    });

    it("keeps outline controls inside a vertical-only scroll owner", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", state);
        fixture.componentInstance.activePanel = "shape";
        fixture.detectChanges();
        fixture.componentInstance.selectShapeSection("shape-outline");
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const scroll = host.querySelector<HTMLElement>(".object-format__scroll")!;
        const slider = sectionElement(fixture, "shape-outline").querySelector<HTMLElement>("cs-slider")!;
        const scrollStyle = getComputedStyle(scroll);
        const sliderStyle = getComputedStyle(slider);

        expect(scrollStyle.overflowX).toBe("hidden");
        expect(scrollStyle.overflowY).toBe("auto");
        expect(parseFloat(sliderStyle.marginLeft)).toBeGreaterThan(0);
        expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth);
    });

    it("keeps hierarchy available while limiting object arrangement to multi-selection", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", { ...state, blockIds: ["shape-1"] });
        fixture.componentInstance.activePanel = "layout";
        fixture.componentRef.setInput("activeLayout", "under");
        fixture.detectChanges();
        const compactPanel = fixture.nativeElement.querySelector(".object-layout-panel");
        expect(compactPanel).not.toBeNull();
        const activeLayout = fixture.nativeElement.querySelector('.object-layout-option[aria-label="衬于文字下方"]');
        expect(activeLayout.classList.contains("active")).toBe(true);
        expect(activeLayout.getAttribute("aria-pressed")).toBe("true");
        const activeLayoutLabel = (activeLayout as HTMLElement).querySelector<HTMLElement>("span")!;
        expect(activeLayoutLabel.textContent?.trim()).toBe("衬于文字下方");
        expect(getComputedStyle(activeLayout).flexDirection).toBe("row");
        expect(activeLayoutLabel.clientHeight).toBeGreaterThan(0);
        expect(fixture.nativeElement.querySelector('[data-object-format-section="multi-object"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-object-format-section="hierarchy"]')).not.toBeNull();
        expect(Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(".object-layout-option span")).every((label) => label.clientHeight > 0)).toBe(true);

        fixture.componentRef.setInput("state", state);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('[data-object-format-section="multi-object"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-object-format-section="hierarchy"]')).not.toBeNull();
    });

    it("hides absolute-only arrangement tools for inline and top-bottom layout", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", { ...state, blockIds: ["shape-1"] });
        fixture.componentInstance.activePanel = "layout";

        for (const layout of ["inline", "top-bottom"] as const) {
            fixture.componentRef.setInput("activeLayout", layout);
            fixture.detectChanges();
            expect(fixture.nativeElement.querySelector('section[aria-label="页面对齐"]')).toBeNull();
            expect(fixture.nativeElement.querySelector('[data-object-format-section="hierarchy"]')).toBeNull();
        }

        fixture.componentRef.setInput("activeLayout", "over");
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('section[aria-label="页面对齐"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-object-format-section="hierarchy"]')).not.toBeNull();
    });

    it("lists supported layouts in one column with a single selected indicator", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", {
            ...state,
            blockIds: ["text-box-1"],
        });
        fixture.componentRef.setInput("supportedLayouts", [
            "top-bottom",
            "under",
            "over",
        ]);
        fixture.componentInstance.activePanel = "layout";
        fixture.componentRef.setInput("activeLayout", "top-bottom");
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('[aria-label="嵌入型"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[aria-label="上下型"]')).not.toBeNull();
        const layoutGrid = fixture.nativeElement.querySelector(".object-layout-list");
        expect(getComputedStyle(layoutGrid).flexDirection).toBe("column");
        expect(layoutGrid.querySelectorAll(".object-layout-option__check").length).toBe(1);
        expect(layoutGrid.querySelector('[aria-label="上下型"] .object-layout-option__check')).not.toBeNull();
    });

    it("emits preview while a CSES slider moves and one model patch on commit", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", state);
        fixture.componentInstance.activePanel = "shape";
        const actions: string[] = [];
        fixture.componentInstance.action.subscribe((action) => actions.push(action.name));
        fixture.detectChanges();

        fixture.componentInstance.fillOpacityValue(40);
        expect(actions).toEqual(["preview"]);
        fixture.componentInstance.commitSlider("shape-fill-opacity");
        expect(actions).toEqual(["preview", "patch"]);
    });

    it("connects the expanded CSES controls to canonical section patches", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", state);
        const patches: ObjectFormatPatch[] = [];
        fixture.componentInstance.action.subscribe((action) => {
            if (action.name === "patch")
                patches.push(action.patch);
        });
        fixture.detectChanges();

        const gradient = createObjectPaint("linear-gradient");
        gradient.stops[1] = { ...gradient.stops[1]!, offset: 0.58 };
        fixture.componentInstance.paintChangeValue("shape", gradient);
        fixture.componentInstance.dashChangeValue("dash-dot");
        fixture.componentInstance.marginChangeValue(0, 18);
        fixture.componentInstance.textFontFamilyChangeValue(fixture.componentInstance.fontOptions[0].value);
        fixture.componentInstance.transformChangeValue("arch-up");

        expect(patches.length).toBe(5);
        expect((patches[0]["shapeFill"] as typeof gradient).stops[1]?.offset).toBe(0.58);
        expect((patches[1]["shapeOutline"] as {
            dash: string;
        }).dash).toBe("dash-dot");
        expect((patches[2]["textFrame"] as {
            margins: number[];
        }).margins[0]).toBe(18);
        expect((patches[3]["textStyle"] as {
            fontFamily: string;
        }).fontFamily).toBe(fixture.componentInstance.fontOptions[0].value);
        expect((patches[4]["textStyle"] as {
            transform: string;
        }).transform).toBe("arch-up");
    });

    it("reveals picture configuration only after a user source exists", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        const emptyPicture = createObjectPaint("picture");
        fixture.componentRef.setInput("state", stateWithShapeFill(emptyPicture));
        fixture.componentInstance.activePanel = "shape";
        fixture.detectChanges();

        const fillSection = sectionElement(fixture, "shape-fill");
        const urlInput = fillSection.querySelector<HTMLInputElement>('input[type="url"]');
        expect(urlInput?.value).toBe("");
        expect(fillSection.querySelector('[data-object-format-picture-config="shape"]')).toBeNull();
        expect(fixture.componentInstance.showsPaintOpacity(emptyPicture)).toBe(false);

        const userFill = {
            ...emptyPicture,
            src: "https://cdn.example.com/fill.png",
        };
        fixture.componentRef.setInput("state", stateWithShapeFill(userFill));
        fixture.detectChanges();

        expect(fillSection.querySelector('[data-object-format-picture-config="shape"]')).not.toBeNull();
        expect(urlInput?.value).toBe("https://cdn.example.com/fill.png");
        expect(fixture.componentInstance.showsPaintOpacity(userFill)).toBe(true);
    });

    it("previews batched effects and writes only after explicit confirmation", async () => {
        await TestBed.configureTestingModule({
            imports: [ObjectFormatToolbarComponent],
        }).compileComponents();
        const fixture = TestBed.createComponent(ObjectFormatToolbarComponent);
        fixture.componentRef.setInput("state", state);
        const actions: Array<{
            name: string;
            patch?: ObjectFormatPatch;
        }> = [];
        fixture.componentInstance.action.subscribe((action) => actions.push(action));
        fixture.detectChanges();

        fixture.componentInstance.effectEnabledValue("shadow", true);
        fixture.componentInstance.shadowNumberValue("blur", 18);
        fixture.componentInstance.effectEnabledValue("glow", true);
        fixture.componentInstance.glowNumberValue(12);

        expect(actions.every((action) => action.name === "preview")).toBe(true);
        expect(actions.some((action) => action.name === "patch")).toBe(false);
        fixture.componentInstance.applyShapeEffects();
        const patches = actions.filter((action) => action.name === "patch");
        expect(patches.length).toBe(1);
        expect(patches[0]?.patch?.shapeEffects?.shadow.blur).toBe(18);
        expect(patches[0]?.patch?.shapeEffects?.glow.radius).toBe(12);

        fixture.componentInstance.textEffectEnabledValue("shadow", true);
        fixture.componentInstance.textEffectOpacityValue("shadow", 35);
        fixture.componentInstance.cancelTextEffects();
        expect(actions.at(-1)?.name).toBe("restore-preview");
    });
});

function stateWithShapeFill(shapeFill: ObjectPaint): BlockObjectFormatSelectionState {
    const targetFormat = { ...format, shapeFill };
    return {
        ...state,
        targets: state.targets.map((target) => ({
            ...target,
            format: targetFormat,
        })),
        values: {
            ...state.values,
            shapeFill: { mixed: false, value: shapeFill },
        },
    };
}

function sectionBody(fixture: {
    nativeElement: HTMLElement;
}, section: string): Element | null {
    return fixture.nativeElement.querySelector(`[data-object-format-section="${section}"] > .object-format__section-body`);
}

function sectionElement(fixture: {
    nativeElement: HTMLElement;
}, section: string): HTMLElement {
    return fixture.nativeElement.querySelector(`[data-object-format-section="${section}"]`)!;
}
