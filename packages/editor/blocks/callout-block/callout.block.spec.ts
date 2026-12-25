import { CsEmojiPickerComponent } from "@cses/ui/emoji-picker";
import { Subject } from "rxjs";
import { CalloutBlockComponent } from "./callout.block";

describe("CalloutBlockComponent emoji picker", () => {
    it("uses the CSES picker and persists the selected native emoji", () => {
        const selection$ = new Subject<any>();
        const componentRef = {
            instance: { csEmojiSelect: selection$ },
            setInput: vi.fn().mockName("setInput"),
        };
        const createConnectedOverlay = vi.fn().mockName("createConnectedOverlay").mockReturnValue({ componentRef });
        const updateProps = vi.fn().mockName("updateProps");
        const block = Object.create(CalloutBlockComponent.prototype) as CalloutBlockComponent;
        Object.assign(block as any, {
            doc: {
                isReadonly: false,
                readonlyManager: { isReadonly: () => false },
                overlayService: { createConnectedOverlay },
            },
            _closePicker$: new Subject<void>(),
            updateProps,
        });
        const target = document.createElement("span");
        const event = {
            currentTarget: target,
            preventDefault: vi.fn().mockName("preventDefault"),
            stopPropagation: vi.fn().mockName("stopPropagation"),
        } as unknown as Event;

        block.onPickEmoji(event);

        expect(vi.mocked(createConnectedOverlay).mock.lastCall![0]).toEqual(expect.objectContaining({
            component: CsEmojiPickerComponent,
            target,
            backdrop: true,
        }));
        expect(componentRef.setInput).toHaveBeenCalledWith("csShowSearch", true);
        expect(componentRef.setInput).toHaveBeenCalledWith("csLocale", "zh-CN");

        selection$.next({ emoji: { native: "🚀" } });

        expect(updateProps).toHaveBeenCalledTimes(1);

        expect(updateProps).toHaveBeenCalledWith({ prefix: "🚀" });
        selection$.next({ emoji: { native: "✅" } });
        expect(updateProps).toHaveBeenCalledTimes(1);
    });
});
