import { ChangeDetectionStrategy, Component } from "@angular/core";
import {EditableBlockComponent} from "../../framework";
import {TodoBlockModel} from "./index";

@Component({
  selector: 'div.todo-block',
  template: `
    <button class="todo-block-button" contenteditable="false" (mousedown)="toggleCompleted($event)">
      <i [class]="['bc_icon', props.checked ? 'bc_xuanzhong-fill' : 'bc_weixuanzhong']"></i>
    </button>
    <div class="edit-container"></div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.justify-content]': 'listJustifyContent',
    '[class.is-checked]': 'checked',
  }
})
export class TodoBlockComponent extends EditableBlockComponent<TodoBlockModel> {

  get listJustifyContent() {
    const align = this.props.textAlign
    return align === 'center' || align === 'right' ? align : undefined
  }

  get checked() {
    return this._native.props.checked
  }

  toggleCompleted(e: Event) {
    e.preventDefault()
    this.updateProps({
      checked: this.props.checked ? 0 : Date.now()
    })
    this.changeDetectorRef.detectChanges()
  }
}
