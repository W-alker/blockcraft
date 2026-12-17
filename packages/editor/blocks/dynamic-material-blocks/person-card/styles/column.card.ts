import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {PLACEHOLDER_VIEW, fallbackAvatar, type PersonCardView} from '../person-card-view.util';

/** 排版宽度独立于内容尺度；同一组件也用于配置面板缩略图。 */
@Component({
    selector: 'pc-column',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './column.card.scss',
    template: `
        @let v = view();
        <div class="card">
            <img class="card__avatar" [src]="v.avatar" alt="" (error)="fallbackAvatar($event)" />
            <span class="card__col" [attr.data-dept-position]="v.dept">
                @if (v.desc && v.dept === 'above') { <span class="card__desc">{{ v.desc }}</span> }
                <span class="card__identity">
                    <span class="card__name">{{ v.name }}</span>
                </span>
                @if (v.desc && v.dept !== 'above') { <span class="card__desc">{{ v.desc }}</span> }
            </span>
        </div>
    `
})
export class ColumnCardComponent {
    readonly view = input<PersonCardView>(PLACEHOLDER_VIEW);
    protected readonly fallbackAvatar = fallbackAvatar;
}
