import { ChangeDetectionStrategy, Component, inject, output, input } from "@angular/core";
import { NgComponentOutlet, NgTemplateOutlet } from "@angular/common";
import { CsIconComponent, CsIconRegistry } from '@cses/ui/icon';
import { CsSwitchComponent } from '@cses/ui/switch';
import { BcFloatToolbarComponent, BcFloatToolbarItemComponent, BcOverlayTriggerDirective } from "../../../components";
import { registerBlockCraftIcons } from "@ccc/blockcraft/components/svg-icon";
import {
  BlockMenuActionEvent,
  BlockMenuDropdownItem,
  BlockMenuItem,
  BlockMenuSortAction,
  BlockMenuSortItem,
  BlockMenuSwitchItem
} from "../types";

@Component({
  selector: "bc-block-menu",
  template: `
    <bc-float-toolbar [direction]="direction()" [styles]="toolbarStyles">
      <ng-container *ngTemplateOutlet="menuItemsTpl; context: { $implicit: visibleItems, path: [] }"></ng-container>
    </bc-float-toolbar>

    <ng-template #menuItemsTpl let-items let-path="path">
      @for (item of items; track trackByItem($index, item)) {
        @if (item.type === "divider") {
          <span class="bc-float-toolbar__divider"></span>
        } @else if (item.type === "custom") {
          <bc-float-toolbar-item [class.compact-item]="compact()" class="custom-item"
                                 [class.appearance-picker-item]="item.name === 'block-appearance-colors'"
                                 [disabled]="isDisabled(item)">
            <div class="custom-content" (mousedown)="$event.stopPropagation()">
              @if (item.template) {
                <ng-container *ngTemplateOutlet="item.template; context: item.templateContext || {}"></ng-container>
              } @else if (item.component) {
                <ng-container *ngComponentOutlet="item.component; inputs: item.componentInputs || {}"></ng-container>
              } @else if (item.label) {
                <span>{{ item.label }}</span>
              }
            </div>
          </bc-float-toolbar-item>
        } @else if (item.type === "dropdown") {
          <bc-float-toolbar-item [class.compact-item]="compact()" [icon]="item.icon" [svgIcon]="item.svgIcon" [title]="item.desc || item.label"
                                 [class.appearance-menu-item]="item.name === 'block-appearance'"
                                 [disabled]="isDisabled(item)"
                                 [bcOverlayDisabled]="isDisabled(item)"
                                 [expandable]="true"
                                 [bcOverlayTrigger]="subMenuTpl"
                                 [positions]="item.positions || defaultSubMenuPositions"
                                 [offsetX]="item.offsetX ?? 2">
            <span>{{ item.label }}</span>
          </bc-float-toolbar-item>
          <ng-template #subMenuTpl>
            <bc-float-toolbar direction="column" data-bc-overlay-scroll-content [class.bc-block-menu-surface]="compact()" [styles]="getSubMenuStyles(item)">
              <ng-container
                *ngTemplateOutlet="menuItemsTpl; context: { $implicit: item.items, path: appendPath(path, item) }"></ng-container>
            </bc-float-toolbar>
          </ng-template>
        } @else if (item.type === "switch") {
          <bc-float-toolbar-item [class.compact-item]="compact()" [icon]="item.icon" [svgIcon]="item.svgIcon" [title]="item.desc || item.label"
                                 [disabled]="isDisabled(item)"
                                 [active]="item.checked"
                                 (mousedown)="onSwitchItemClick(item, path, $event)">
            <span>{{ item.label }}</span>
            @if (item.control === 'switch') {
              <cs-switch csSize="sm" [attr.aria-label]="item.label" [csChecked]="item.checked" [csDisabled]="isDisabled(item)"
                         (mousedown)="$event.preventDefault(); $event.stopPropagation()" (click)="$event.stopPropagation()"
                         (keydown.space)="$event.stopPropagation()" (csCheckedChange)="onSwitchValueChange(item, path, $event)" />
            } @else {
              <i class="bc_icon bc_duihao switch-check" [class.checked]="item.checked"></i>
            }
          </bc-float-toolbar-item>
        } @else if (item.type === "sort") {
          <bc-float-toolbar-item [class.compact-item]="compact()" class="sort-item" [icon]="item.icon" [svgIcon]="item.svgIcon" [title]="item.desc || item.label"
                                 [disabled]="isDisabled(item)">
            <span>{{ item.label }}</span>
            <div class="sort-actions">
              @for (action of item.actions; track action.key) {
                <button type="button" class="sort-action"
                        [class.active]="!!action.active"
                        [class.disabled]="!!action.disabled"
                        [attr.title]="action.label"
                        (mousedown)="onSortActionClick(item, action, path, $event)">
                  @if (action.svgIcon) {
                    <cs-icon class="sort-action-svg" [csType]="action.svgIcon" useSvg [attr.data-bc-svg-icon]="action.svgIcon"></cs-icon>
                  } @else if (action.icon) {
                    <i [class]="['bc_icon', action.icon]"></i>
                  } @else {
                    <span>{{ action.label || action.key }}</span>
                  }
                </button>
              }
            </div>
          </bc-float-toolbar-item>
        } @else {
          <bc-float-toolbar-item [class.compact-item]="compact()" [icon]="item.icon" [svgIcon]="item.svgIcon" [title]="item.desc || item.label"
                                 [disabled]="isDisabled(item)"
                                 [active]="!!item.active"
                                 (mousedown)="onSimpleItemClick(item, path, $event)">
            <span>{{ item.label }}</span>
          </bc-float-toolbar-item>
        }
      }
    </ng-template>
  `,
  styles: [`
    bc-float-toolbar-item {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 36px;
      padding: 0 8px;
      border-radius: 4px;
      cursor: pointer;
    }

    bc-float-toolbar-item > span {
      font-size: 14px;
      line-height: 20px;
      flex: 1;
    }

    bc-float-toolbar-item.compact-item {height:30px;padding:5px 7px;gap:8px}
    bc-float-toolbar-item.compact-item > span {font-size:14px;line-height:20px}
    bc-float-toolbar-item.compact-item > i {font-size:14px;width:16px;flex:0 0 16px;text-align:center}
    bc-float-toolbar-item.compact-item.custom-item {height:auto;padding:0}

    bc-float-toolbar-item.custom-item {
      height: auto;
      padding: 0;
      cursor: default;
    }

    bc-float-toolbar-item.custom-item.appearance-picker-item,
    bc-float-toolbar-item.custom-item.appearance-picker-item:hover {
      padding: 0;
      background: transparent;
    }

    bc-float-toolbar-item.appearance-menu-item:hover,
    bc-float-toolbar-item.appearance-menu-item.float-children-opened {
      background: transparent;
    }

    .switch-check {
      color: transparent;
      font-size: 14px;
      transition: color .12s ease-in-out;
    }

    .switch-check.checked {
      color: var(--bc-active-color);
    }

    .sort-item {
      justify-content: space-between;
      gap: 6px;
    }

    .custom-content {
      width: 100%;
    }

    .sort-actions {
      display: inline-flex;
      gap: 2px;
      align-items: center;
    }

    .sort-action-svg {
      width: 1em;
      height: 1em;
    }

    .sort-action {
      border: 0;
      outline: none;
      background: transparent;
      box-shadow: none;
      appearance: none;
      color: var(--bc-color-lighter);
      height: 24px;
      min-width: 24px;
      border-radius: 4px;
      padding: 0 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }

    .sort-action:hover {
      background: var(--bc-bg-hover);
    }

    .sort-action.active {
      color: var(--bc-active-color);
    }

    .sort-action.disabled {
      cursor: not-allowed;
      color: var(--bc-color-disabled);
    }

    .sort-action:focus,
    .sort-action:focus-visible {
      outline: none;
      box-shadow: none;
    }
  `],
  imports: [
    CsSwitchComponent,
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent,
    BcOverlayTriggerDirective,
    CsIconComponent,
    NgTemplateOutlet,
    NgComponentOutlet
  ],
  host: {'[class.compact]': 'compact()'},
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockMenuComponent {
  private readonly iconRegistry = inject(CsIconRegistry, { optional: true });

  constructor() {
    registerBlockCraftIcons(this.iconRegistry);
  }

  readonly compact = input(false);

  readonly items = input<BlockMenuItem[]>([]);

  readonly direction = input<"row" | "column">("column");

  readonly menuWidth = input(200);

  readonly styles = input("");

  readonly embedded = input(false);

  readonly menuDisabled = input(false);

  readonly itemAction = output<BlockMenuActionEvent>()

  protected readonly defaultSubMenuPositions: BlockMenuDropdownItem["positions"] = ["right-center"]

  get visibleItems() {
    return this.items().filter(item => !item.hidden)
  }

  get toolbarStyles() {
    const styles = this.styles();
    if (styles) return styles
    if (this.embedded()) {
      return `display: block; width: 100%; box-sizing: border-box; background: transparent; box-shadow: none; border-radius: 0; padding: 0;`
    }
    return `display: block; width: ${this.menuWidth()}px;`
  }

  protected isDisabled(item: BlockMenuItem) {
    return this.menuDisabled() || !!("disabled" in item && item.disabled)
  }

  protected getSubMenuStyles(item: BlockMenuDropdownItem) {
    const width = item.menuWidth ?? this.menuWidth()
    const padding = item.items.every(child => child.type === 'custom') ? '0' : this.compact() ? '6px' : 'var(--bc-padding-sm)'
    return `display: block; box-sizing: border-box; width: ${width}px; max-height: min(70vh, var(--_bc-overlay-content-max-height, 100vh)); padding: ${padding}; overflow-x: hidden; overflow-y: auto;`
  }

  protected appendPath(path: BlockMenuDropdownItem[], item: BlockMenuDropdownItem) {
    return [...path, item]
  }

  protected trackByItem(index: number, item: BlockMenuItem) {
    return `${item.type}:${item.name}:${index}`
  }

  protected onSimpleItemClick(item: BlockMenuItem,
                              path: BlockMenuDropdownItem[],
                              event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (item.type !== "simple") return
    if (this.isDisabled(item)) return
    this.itemAction.emit({
      item,
      path,
      source: "simple"
    })
  }

  protected onSwitchItemClick(item: BlockMenuSwitchItem, path: BlockMenuDropdownItem[], event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    this.onSwitchValueChange(item, path, !item.checked)
  }

  protected onSwitchValueChange(item: BlockMenuSwitchItem, path: BlockMenuDropdownItem[], checked: boolean) {
    if (this.isDisabled(item)) return
    this.itemAction.emit({
      item,
      path,
      source: "switch",
      checked
    })
  }

  protected onSortActionClick(item: BlockMenuSortItem,
                              action: BlockMenuSortAction,
                              path: BlockMenuDropdownItem[],
                              event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (this.isDisabled(item) || action.disabled) return
    this.itemAction.emit({
      item,
      path,
      source: "sort",
      sortAction: action
    })
  }
}
