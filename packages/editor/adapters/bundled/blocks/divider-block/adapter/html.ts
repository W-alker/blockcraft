import {BlockHtmlAdapterMatcher} from "@ccc/blockcraft/adapters";
import {encodeAdapterProps} from "@ccc/blockcraft/adapters";
import {HastUtils} from "@ccc/blockcraft/adapters";
import {createDividerBlockSnapshot} from '@ccc/blockcraft/framework/block-std/primitives'
import {applyDividerAdapterProps, dividerAdapterProps} from './props';

const encodedProps = (properties: Record<string, unknown> | undefined) =>
  properties?.['dataBcProps'] ?? properties?.['data-bc-props'];

export const dividerBlockHtmlAdapterMatcher: BlockHtmlAdapterMatcher = {
  toMatch: o => HastUtils.isElement(o.node) && o.node.tagName === 'hr',
  fromMatch: o => o.node.flavour === 'divider',
  toBlockSnapshot: {
    enter: (o, context) => {
      if (!HastUtils.isElement(o.node)) {
        return;
      }
      const { walkerContext } = context;
      const snapshot = createDividerBlockSnapshot();
      applyDividerAdapterProps(
        snapshot.props,
        encodedProps(o.node.properties),
      );
      walkerContext
        .openNode(
          snapshot,
          'children'
        )
        .closeNode();
    },
  },
  fromBlockSnapshot: {
    enter: (o, context) => {
      const { walkerContext } = context;
      const props = encodeAdapterProps(dividerAdapterProps(o.node.props));
      walkerContext
        .openNode(
          {
            type: 'element',
            tagName: 'hr',
            properties: props ? {dataBcProps: props} : {},
            children: [],
          },
          'children'
        )
        .closeNode();
    },
  },
};
