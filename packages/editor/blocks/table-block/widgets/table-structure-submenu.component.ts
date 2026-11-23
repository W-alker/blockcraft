import {ChangeDetectionStrategy, Component, Input} from '@angular/core'
import type {TableStructureToolbarComponent} from './table-structure-toolbar.component'
import {CsTooltipDirective} from '@cses/ui'

/** Table-owned secondary menu; every command resolves the main menu's ID bookmark. */
@Component({
  selector: 'table-structure-submenu', standalone: true,
  imports: [CsTooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './table-structure-submenu.component.html',
  styleUrl: './table-structure-toolbar.component.scss',
  host: {'contenteditable': 'false', 'data-bc-native-input': 'true', 'class': 'table-settings-host', '[class.align-settings-host]': "kind === 'align'",
    '(mouseenter)': 'controller.keepSubmenu()', '(mouseleave)': 'controller.deferSubmenuClose()',
    '(mousedown)': 'controller.onHostMouseDown($event)', '(keydown)': 'onKeyDown($event)'},
})
export class TableStructureSubmenuComponent {
  @Input({required: true}) controller!: TableStructureToolbarComponent
  @Input({required: true}) kind!: 'align' | 'color' | 'width' | 'insert'
  onKeyDown(event: KeyboardEvent) {
    if (this.kind === 'align' && ['ArrowUp','ArrowDown'].includes(event.key)) {
      const buttons = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button'))
      const index = buttons.indexOf(event.target as HTMLButtonElement)
      if (index >= 0) {
        event.preventDefault(); event.stopPropagation()
        buttons[(index + (event.key === 'ArrowDown' ? 3 : -3) + buttons.length) % buttons.length].focus({preventScroll:true})
        return
      }
    }
    this.controller.onMenuKeyDown(event)
  }
}
