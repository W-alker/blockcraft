import type {DocFilePort} from '@ccc/blockcraft/framework/ports';
import {ASTWalker} from "../base/ast-walker";
import type {BlockSnapshot as IBlockSnapshot} from '@ccc/blockcraft/framework/model';
import type {AdapterContext} from "../types";
import type {BlockMarkdownAdapterMatcher} from "./block-adapter";
import type {MarkdownDeltaConverter} from "./delta-converter";
import type {MarkdownAST} from "./type";

export interface WalkMarkdownAstOptions {
  readonly blockMatchers: readonly BlockMarkdownAdapterMatcher[]
  readonly fileService: DocFilePort
  readonly adapterConfigs: Map<string, string>
  readonly deltaConverter: MarkdownDeltaConverter
}

export function walkMarkdownAstToBlockSnapshot(
  markdown: MarkdownAST,
  snapshot: IBlockSnapshot,
  options: WalkMarkdownAstOptions,
): Promise<IBlockSnapshot> {
  const walker = new ASTWalker<MarkdownAST, IBlockSnapshot>();
  const {blockMatchers, fileService, adapterConfigs, deltaConverter} = options;
  let sharedContext: AdapterContext<
    MarkdownAST,
    IBlockSnapshot,
    MarkdownDeltaConverter
  > | null = null;

  walker.setONodeTypeGuard(
    (node): node is MarkdownAST =>
      !Array.isArray(node) &&
      'type' in (node as object) &&
      (node as MarkdownAST).type !== undefined
  );
  walker.setEnter(async (o, context) => {
    for (const matcher of blockMatchers) {
      if (matcher.toMatch(o)) {
        if (!sharedContext || sharedContext.walkerContext !== context) {
          sharedContext = {
            walker,
            fileManager: fileService,
            walkerContext: context,
            configs: adapterConfigs,
            deltaConverter,
          };
        }
        await matcher.toBlockSnapshot.enter?.(o, sharedContext);
        if (matcher.consumes) break;
      }
    }
  });
  walker.setLeave(async (o, context) => {
    for (const matcher of blockMatchers) {
      if (matcher.toMatch(o)) {
        if (!sharedContext || sharedContext.walkerContext !== context) {
          sharedContext = {
            walker,
            walkerContext: context,
            configs: adapterConfigs,
            deltaConverter,
            fileManager: fileService,
          };
        }
        await matcher.toBlockSnapshot.leave?.(o, sharedContext);
        if (matcher.consumes) break;
      }
    }
  });
  return walker.walk(markdown, snapshot);
}
