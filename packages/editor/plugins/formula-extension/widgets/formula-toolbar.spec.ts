import { TestBed } from "@angular/core/testing";
import { FormulaBlockToolbar } from "./formula-toolbar";

describe("FormulaBlockToolbar", () => {
    const createMockDoc = () => ({} as BlockCraft.Doc);

    it("mounts without block when initialLatex is empty (slash inline formula)", () => {
        vi.useFakeTimers();
        try {
            const fixture = TestBed.createComponent(FormulaBlockToolbar);
            fixture.componentRef.setInput("doc", createMockDoc());
            fixture.componentRef.setInput("initialLatex", "");

            expect(() => fixture.detectChanges()).not.toThrow();

            const textarea = fixture.nativeElement.querySelector("textarea.ft-input") as HTMLTextAreaElement;
            const preview = fixture.nativeElement.querySelector(".ft-preview") as HTMLElement;
            expect(textarea.value).toBe("");
            expect(preview.innerHTML).toBe("");

            vi.runAllTimers();
            expect(document.activeElement).toBe(textarea);

            const confirmed: string[] = [];
            fixture.componentInstance.confirm.subscribe(value => confirmed.push(value));
            textarea.value = "E = mc^2";
            textarea.dispatchEvent(new Event("input"));

            expect(preview.querySelector("math")).not.toBeNull();

            const confirmButton = fixture.nativeElement.querySelector("button.ft-btn") as HTMLButtonElement;
            confirmButton.click();
            expect(confirmed).toEqual(["E = mc^2"]);

            fixture.destroy();
        } finally {
            vi.useRealTimers();
        }
    });

    it("mounts without block or initialLatex (fixed toolbar inline formula)", () => {
        vi.useFakeTimers();
        try {
            const fixture = TestBed.createComponent(FormulaBlockToolbar);
            fixture.componentRef.setInput("doc", createMockDoc());

            expect(() => fixture.detectChanges()).not.toThrow();

            const textarea = fixture.nativeElement.querySelector("textarea.ft-input") as HTMLTextAreaElement;
            expect(textarea.value).toBe("");

            vi.runAllTimers();
            expect(document.activeElement).toBe(textarea);

            const confirmed: string[] = [];
            fixture.componentInstance.confirm.subscribe(value => confirmed.push(value));
            textarea.value = "\\alpha + \\beta";
            textarea.dispatchEvent(new Event("input"));
            textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));

            expect(confirmed).toEqual(["\\alpha + \\beta"]);

            fixture.destroy();
        } finally {
            vi.useRealTimers();
        }
    });

    it("renders initialLatex and places caret at end when editing an inline formula", () => {
        vi.useFakeTimers();
        try {
            const fixture = TestBed.createComponent(FormulaBlockToolbar);
            fixture.componentRef.setInput("doc", createMockDoc());
            fixture.componentRef.setInput("initialLatex", "x^2 + y^2");

            expect(() => fixture.detectChanges()).not.toThrow();

            const textarea = fixture.nativeElement.querySelector("textarea.ft-input") as HTMLTextAreaElement;
            const preview = fixture.nativeElement.querySelector(".ft-preview") as HTMLElement;
            expect(textarea.value).toBe("x^2 + y^2");
            expect(preview.querySelector("math")).not.toBeNull();

            vi.runAllTimers();
            expect(document.activeElement).toBe(textarea);
            expect(textarea.selectionStart).toBe("x^2 + y^2".length);
            expect(textarea.selectionEnd).toBe("x^2 + y^2".length);

            fixture.destroy();
        } finally {
            vi.useRealTimers();
        }
    });

    it("loads latex from block props when editing a formula block", () => {
        vi.useFakeTimers();
        try {
            const fixture = TestBed.createComponent(FormulaBlockToolbar);
            fixture.componentRef.setInput("doc", createMockDoc());
            fixture.componentRef.setInput("block", {
                props: { latex: "a^2 + b^2 = c^2" },
            } as unknown as BlockCraft.IBlockComponents["formula"]);

            expect(() => fixture.detectChanges()).not.toThrow();

            const textarea = fixture.nativeElement.querySelector("textarea.ft-input") as HTMLTextAreaElement;
            const preview = fixture.nativeElement.querySelector(".ft-preview") as HTMLElement;
            expect(textarea.value).toBe("a^2 + b^2 = c^2");
            expect(preview.querySelector("math")).not.toBeNull();

            fixture.destroy();
        } finally {
            vi.useRealTimers();
        }
    });

    it("clears the pending focus timer on destroy", () => {
        vi.useFakeTimers();
        try {
            const fixture = TestBed.createComponent(FormulaBlockToolbar);
            fixture.componentRef.setInput("doc", createMockDoc());
            fixture.detectChanges();

            const textarea = fixture.nativeElement.querySelector("textarea.ft-input") as HTMLTextAreaElement;
            const focusSpy = vi.spyOn(textarea, "focus");

            fixture.destroy();
            vi.runAllTimers();

            expect(focusSpy).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });
});
