import { TestBed } from "@angular/core/testing";
import { CommentPad } from "./comment-pad";

describe("CommentPad", () => {
    it("mounts with only doc when optional selection and close inputs are omitted", () => {
        const fixture = TestBed.createComponent(CommentPad);
        fixture.componentRef.setInput("doc", {} as BlockCraft.Doc);

        expect(() => fixture.detectChanges()).not.toThrow();

        const submitted: string[] = [];
        fixture.componentInstance.addComment.subscribe(value => submitted.push(value));
        (fixture.componentInstance as any)._value = "hello";
        fixture.componentInstance.onSubmit();
        expect(submitted).toEqual(["hello"]);

        fixture.destroy();
        expect(() => fixture.componentInstance.focus()).not.toThrow();
    });
});
