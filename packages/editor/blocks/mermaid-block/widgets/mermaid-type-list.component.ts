import { ChangeDetectionStrategy, Component, output } from "@angular/core";
import { BcFloatToolbarComponent } from '../../../components/float-toolbar/float-toolbar';
import { BcFloatToolbarItemComponent } from '../../../components/float-toolbar/float-toolbar-item';
import { MERMAID_TYPE_LIST } from "../const";
import { IMermaidType } from "../types";

@Component({
  selector: 'mermaid-type-list',
  template: `
    <bc-float-toolbar (onItemClick)="onItemClicked($event)" direction="column">
      @for (item of typeList; track item.name) {
        <bc-float-toolbar-item [name]="item.prefix">{{ item.name }}</bc-float-toolbar-item>
      }
    </bc-float-toolbar>
  `,
  imports: [
    BcFloatToolbarComponent,
    BcFloatToolbarItemComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MermaidTypeListComponent {
  protected typeList = MERMAID_TYPE_LIST

  readonly itemClicked = output<IMermaidType>()

  onItemClicked($event: BcFloatToolbarItemComponent) {
    const matched = this.typeList.find(i => i.prefix === $event.name);
    if (matched) {
      this.itemClicked.emit(matched);
    }
  }
}
