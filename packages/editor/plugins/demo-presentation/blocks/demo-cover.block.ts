import {ChangeDetectionStrategy, Component} from "@angular/core";
import {
  BaseBlockComponent,
  BlockNodeType, generateId,
  IBlockSchemaOptions,
  NoEditableBlockNative
} from "../../../framework";

export interface DemoCoverBlockModel extends NoEditableBlockNative {
  flavour: "demo-cover",
  nodeType: BlockNodeType.void,
  props: {
    title: string,
    banner?: {
      url: string
    },
    author?: {
      name: string,
      avatar?: string,
      info?: string
    }
  }
}

@Component({
  selector: "demo-cover-block",
  template: `
    <div class="content-area" [class.without-banner]="!props.banner?.url">
      <div class="title">{{ props.title }}</div>
      <div class="auth-info">
        @if(props.author?.avatar) {
          <div class="author-avatar">
            <img [src]="props.author?.avatar" alt="Author Avatar">
          </div>
        }
        <div class="author-text">{{ props.author?.name }} {{ props.author?.info }}</div>
      </div>
      <div class="current-time">{{ time }}</div>
    </div>

  `,
  styles: [`
    :host {
      margin: 0 !important;
      display: flex;
      flex-direction: column;
      justify-content: center;
      height: calc(80vh / var(--demo-view-scale, 1));
      width: 100%;
      position: relative;
      background: transparent;
      transform: none !important;
      /* 背景由未缩放的演示舞台绘制，块内只承载标题、作者和时间。 */
      isolation: isolate;

      &.selected {
        background: transparent !important;
      }

      .content-area {
        position: relative;
        z-index: 1;
        flex: 1;
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        padding: 3rem 2rem;
        text-align: center;

        /* 让反色文字在本层白底上混合，无图时保留清晰的黑字。 */
        &.without-banner {
          background: white;

          .auth-info {
            mix-blend-mode: normal;
          }

          .author-text {
            mix-blend-mode: difference;
          }
        }
      }

      /* 保留已有的白色反色文字与阴影。有图时沿用原有文字外观；无图时在内容层白底上
         混合得到深色文字，作者头像保持正常颜色。isolation 避免影响其他页面与控制栏。 */
      .title, .auth-info, .current-time {
        color: #ffffff;
        mix-blend-mode: difference;
      }

      .title {
        font-size: calc(var(--bc-fs) * 3.5);
        font-weight: 700;
        margin-bottom: 24px;
        line-height: 1.2;
        letter-spacing: 1px;
        text-shadow:
          0 1px 2px rgba(0, 0, 0, 0.55),
          0 2px 12px rgba(0, 0, 0, 0.35);
      }

      .auth-info {
        display: flex;
        align-items: center;
        gap: 0.5em;
        font-size: calc(var(--bc-fs) * 1.2);
        text-shadow:
          0 1px 2px rgba(0, 0, 0, 0.55),
          0 1px 6px rgba(0, 0, 0, 0.3);
      }

      .author-avatar {
        img {
          width: 30px;
          height: 30px;
          border-radius:50%;
          overflow:hidden;
        }
      }

      .author-text {
        font-weight: 500;
      }

      .current-time {
        font-size: var(--bc-fs);
        font-weight: 400;
        margin-top: 1em;
        text-shadow:
          0 1px 2px rgba(0, 0, 0, 0.55),
          0 1px 6px rgba(0, 0, 0, 0.3);
      }

      .company-info {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        color: #7f8c8d;
        font-size: 0.9rem;
      }

      .company-logo {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        background: linear-gradient(135deg, #3498db, #2980b9);
        color: white;
        border-radius: 4px;
        font-weight: bold;
        font-size: 0.8rem;
      }

      .date-info {
        color: #7f8c8d;
        font-size: 0.9rem;
        font-weight: 500;
      }

    }
  `],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DemoCoverBlockComponent extends BaseBlockComponent<DemoCoverBlockModel> {

  time = ''

  override ngOnInit() {
    super.ngOnInit();
    this.time = new Date().toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  }
}

export const DemoCoverBlockSchema: IBlockSchemaOptions<DemoCoverBlockModel> = {
  flavour: "demo-cover",
  nodeType: BlockNodeType.void,
  component: DemoCoverBlockComponent,
  createSnapshot: (props) => {
    return {
      id: generateId(),
      flavour: "demo-cover",
      nodeType: BlockNodeType.void,
      meta: {
      },
      props: {
        ...props
      },
      children: []
    }
  },
  metadata: {
    version: 1,
    label: "演示封面",
    includeChildren: [],
  }
}

declare global {
  namespace BlockCraft {
    interface IBlockComponents {
      'demo-cover': DemoCoverBlockComponent
    }

    interface IBlockCreateParameters {
      'demo-cover': [DemoCoverBlockModel['props']]
    }
  }
}
