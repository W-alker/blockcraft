import {createTransparentBlockAdapterContribution} from '@ccc/blockcraft/adapters'

export const placementLayoutBlockAdapters =
  createTransparentBlockAdapterContribution(
    'placement-layout',
    ['placement-layout'],
  )
