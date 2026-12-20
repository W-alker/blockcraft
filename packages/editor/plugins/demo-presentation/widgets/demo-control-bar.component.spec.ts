import { ChangeDetectorRef, Injector, runInInjectionContext } from "@angular/core";
import { DemoControlBarComponent } from "./demo-control-bar.component";

describe("DemoControlBarComponent", () => {
    it("emits paginated zoom actions", () => {
        const injector = Injector.create({
            providers: [
                {
                    provide: ChangeDetectorRef,
                    useValue: {
                        markForCheck: vi.fn().mockName("markForCheck"),
                    } as unknown as ChangeDetectorRef,
                },
            ],
        });
        const component = runInInjectionContext(injector, () => new DemoControlBarComponent());
        component.pinned = true;
        const actions: string[] = [];
        component.zoomIn.subscribe(() => actions.push("in"));
        component.zoomOut.subscribe(() => actions.push("out"));
        component.fitPage.subscribe(() => actions.push("fit"));

        component.onZoomIn();
        component.onZoomOut();
        component.onFitPage();

        expect(actions).toEqual(["in", "out", "fit"]);
    });
});
