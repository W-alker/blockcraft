import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Input, OnDestroy, OnInit, inject, output, viewChild } from '@angular/core'
import {Subscription} from "rxjs";
import {FormsModule} from "@angular/forms";
import {debounce} from "../../../global";
import {AsyncPipe} from "@angular/common";
import {FindReplaceHelper} from "../find-replace.helper";
import { CsButtonComponent } from "@cses/ui/button";
import { CsTooltipDirective } from "@cses/ui/tooltip";

@Component({
  selector: 'find-replace',
  templateUrl: './find-replace-dialog.html',
  styleUrls: ['./find-replace-dialog.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    AsyncPipe,
    CsButtonComponent,
    CsTooltipDirective,
  ],
})
export class FindReplaceDialog implements OnInit, OnDestroy {
  private cdr = inject(ChangeDetectorRef);

  @Input()
  doc!: BlockCraft.Doc

  readonly onClose = output<void>()

  readonly findInput = viewChild<unknown, ElementRef<HTMLInputElement>>('findInput', { read: ElementRef })

  findText = ''
  replaceText = ''

  @Input()
  helper!: FindReplaceHelper

  private _destroyed = false
  private _ownsHelper = false
  private _stateSubscription?: Subscription

  ngOnInit() {
    this._destroyed = false
    if (!this.helper) {
      this.helper = new FindReplaceHelper(this.doc)
      this.helper.listen()
      this._ownsHelper = true
    }
    this._stateSubscription = this.helper.stateChange$.subscribe(() => this.cdr.markForCheck())
  }

  ngAfterViewInit() {
    this.findInput()!.nativeElement.focus()
  }

  ngOnDestroy() {
    this._destroyed = true
    this._stateSubscription?.unsubscribe()
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
    if (this._ownsHelper) this.helper?.destroy()
    else this.helper?.clearAll()
  }

  onFlagChange(item: FindReplaceHelper['regFlagList'][number]) {
    this.helper.toggleFlag(item)
    this.helper.findAll(this.findText)
    this.cdr.markForCheck()
  }

  findNext() {
    this.helper.findNext()
  }

  findPrev() {
    this.helper.findPrev()
  }

  replaceOne() {
    this.helper.replaceOne(this.replaceText)
  }

  replaceAll() {
    this.helper.replaceAll(this.replaceText)
  }

  private _timer: any
  private _lastFindText = ''
  onFindTextChange = debounce(() => {
    // Firefox can emit both compositionend and input for the same value.
    // A trailing duplicate must not reset navigation after the user moves on.
    if (this._destroyed || this.findText === this._lastFindText) return
    this._lastFindText = this.findText
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
    this.helper.clearAll()
    this.cdr.markForCheck()
    if (!this.findText) return
    if (this.findText.length < 3) {
      this._timer = setTimeout(() => {
        this.helper.findAll(this.findText)
        this.cdr.markForCheck()
      }, 1000)
    } else {
      this.helper.findAll(this.findText)
      this.cdr.markForCheck()
    }
  }, 500)

}
