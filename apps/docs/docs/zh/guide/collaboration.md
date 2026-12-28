# 实时协同、媒体上传与修订审阅

BlockCraft 以 **Yjs CRDT** 作为唯一事实数据源，本地操作与远端协同更新经过完全一致的渲染管线。

## Yjs 数据模型

扁平 `blocks` `Y.Map` 中每个块包含：

- `props`：`Y.Map`，经由 `proxyMap` 与组件属性双向同步
- `meta`：`Y.Map`，存放块级锁、时间戳与实例元数据
- `children`：`Y.Array<string>`（容器块的子块 ID 列表）或 `Y.Text`（可编辑块的 Quill 兼容 Delta）

所有跨并发操作仍需保持精准的位置引用（IME 合成锚点、`@mention` 位置、修订区间）均基于 `Y.RelativePosition`，严禁依赖易漂移的绝对索引。

## 接入协同 Provider

```typescript
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { BlockCraftAwareness } from '@ccc/blockcraft/editor/awa';

const yDoc = new Y.Doc();
const provider = new WebsocketProvider('wss://your-collab-server', roomId, yDoc);
const awareness = new BlockCraftAwareness(doc, provider.awareness, {
  user: { id: currentUser.id, name: currentUser.name, color: '#4857E2' },
});
```

## 文档级媒体上传架构（`DocUploadManager`）

`image`、`attachment`、`video`、`audio` 四类媒体块将上传队列、本地预览、失败续传与协同状态收敛到 `doc.uploads`：

- **Yjs 零 `blob:` 污染**：入库前自动剥离临时 `localObjectURL`，本地预览完全由 `doc.uploads.observeBlock(blockId)` 驱动。
- **心跳存活判定**：`BlockCraftAwareness` 自动绑定 `doc.uploads.attachAwareness(...)`，发送端每 5 秒发送单调 `beat` 心跳，接收端基于本机时钟 15 秒超时巡检，精准区分“协作者上传中”与“已中断”。
- **防脏写回与删除即时中止**：块被本机或远端删除时立即触发 `AbortSignal`；写回远端 URL 前原子校验块可达性、非只读及 CAS 地址一致性，完全免疫虚拟滚动组件回收。

## 只读锁、变更守卫与修订审阅

- **`BlockReadonlyManager`**：基于 `BlockModelGraph` 与 `meta.lock` 解析带归属权与继承语义的块级只读保护，未挂载虚拟块同样生效。
- **`BlockMutationPolicyManager`**：供宿主按业务策略拦截结构、元数据或 Undo/Redo 变更。
- **`DocumentRevisionManager`（`doc.revisions`）**：非破坏性文档修订提案，支持分组批量接受/拒绝与精准撤回，同时作为 `@ccc/blockcraft-agent` 的默认审阅载体。
- **`DocumentCompositionSession`**：将共享 `Y.Doc` 与宿主私有区域 JSON 在独立 `editorDoc` 中组合编辑，网络 Provider 仅连接 `sharedDoc`，隔离业务归属。
