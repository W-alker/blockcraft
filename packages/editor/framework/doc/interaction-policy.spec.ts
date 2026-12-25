import { EDITOR_INTERACTION_PRESETS, resolveEditorInteraction as resolve } from './interaction-policy';
import { OBJECT_TOOLBAR_INTERACTION } from '../../plugins/object-format-toolbar/interaction-config';
import { IMAGE_TOOLBAR_INTERACTION } from '../../plugins/img-toolbar/interaction-config';
import { EMBED_TOOLBAR_INTERACTION } from '../../plugins/embed-frame-extension/interaction-config';
const resolveEditorInteraction = (config: Parameters<typeof resolve>[0]) => resolve(config, [OBJECT_TOOLBAR_INTERACTION, IMAGE_TOOLBAR_INTERACTION, EMBED_TOOLBAR_INTERACTION]);

describe('editor interaction policy', () => {
    it('separates light content frames while preserving legacy group-outline overrides', () => {
        const light = resolveEditorInteraction({ experience: 'light' }).policy.native;
        expect(light.groupOutline).toBe(true);
        expect(light.groupContentOutline).toBe(false);
        const immersive = resolveEditorInteraction({ preset: 'immersive', overrides: { native: { groupOutline: true } } }).policy.native;
        expect(immersive.groupOutline).toBe(true);
        expect(immersive.groupContentOutline).toBe(true);
        const overridden = resolveEditorInteraction({ experience: 'light', overrides: { native: {
                    groupOutline: false, groupContentOutline: true,
                } } }).policy.native;
        expect(overridden.groupOutline).toBe(false);
        expect(overridden.groupContentOutline).toBe(true);
    });

    it('keeps the three existing presets and resolves plugin and native overrides independently', () => {
        expect(EDITOR_INTERACTION_PRESETS.mixed.native.hoverControls).toBe(false);
        expect(EDITOR_INTERACTION_PRESETS.immersive.native.moveExistingBlocks).toBe(false);
        expect(resolveEditorInteraction({ preset: 'design' }).policy.plugins['objectToolbar']!['contentSelection']).toBe(true);
        const resolved = resolveEditorInteraction({ preset: 'mixed', overrides: {
                native: { moveExistingBlocks: false }, plugins: { objectToolbar: { contentSelection: true } },
            } });
        expect(resolved.policy.native.layoutControls).toBe(true);
        expect(resolved.policy.native.moveExistingBlocks).toBe(false);
        expect(resolved.policy.plugins['objectToolbar']!['contentSelection']).toBe(true);
        expect(resolved.policy.plugins['imageToolbar']!['contentSelection']).toBe(false);
        expect(EDITOR_INTERACTION_PRESETS.mixed.native.moveExistingBlocks).toBe(true);
    });

    it('can hide object floating buttons independently of layout controls and movement', () => {
        const resolved = resolveEditorInteraction({ overrides: { native: { objectFloatingHandles: false } } });
        expect(resolved.policy.native.objectFloatingHandles).toBe(false);
        expect(resolved.policy.native.layoutControls).toBe(true);
        expect(resolved.policy.native.moveExistingBlocks).toBe(true);
        expect(EDITOR_INTERACTION_PRESETS.mixed.native.objectFloatingHandles).toBe(true);
    });

    it('keeps flow media controls and image/embed toolbars enabled in immersive by default and independently overridable', () => {
        const immersive = resolveEditorInteraction({ preset: 'immersive' }).policy;
        expect(immersive.native.flowMediaControls).toBe(true);
        expect(immersive.native.layoutControls).toBe(false);
        expect(immersive.native.moveExistingBlocks).toBe(false);
        expect(immersive.plugins['imageToolbar']!['enabled']).toBe(true);
        expect(immersive.plugins['imageToolbar']!['contentSelection']).toBe(false);
        expect(immersive.plugins['embedToolbar']!['enabled']).toBe(true);
        const disabled = resolveEditorInteraction({ preset: 'mixed', overrides: {
                native: { flowMediaControls: false },
                plugins: { imageToolbar: { enabled: false }, embedToolbar: { enabled: false } },
            } }).policy;
        expect(disabled.native.flowMediaControls).toBe(false);
        expect(disabled.native.layoutControls).toBe(true);
        expect(disabled.native.moveExistingBlocks).toBe(true);
        expect(disabled.plugins['imageToolbar']!['enabled']).toBe(false);
        expect(disabled.plugins['embedToolbar']!['enabled']).toBe(false);
    });

    it('copies and freezes both the effective policy and overrides, without modifying caller input', () => {
        const overrides = { native: { hoverControls: true } };
        const resolved = resolveEditorInteraction({ overrides });
        overrides.native.hoverControls = false;
        expect(resolved.overrides.native!.hoverControls).toBe(true);
        expect(Object.isFrozen(resolved.policy.plugins['objectToolbar'])).toBe(true);
        expect(Object.isFrozen(resolved.overrides.native)).toBe(true);
        expect(Object.isFrozen(overrides.native)).toBe(false);
    });

    it('rejects misspelled fields and non-boolean values and normalizes empty groups', () => {
        for (const overrides of [{ unknown: true }, { native: { hoverControl: true } },
            { native: { hoverControls: 'false' } }, { plugins: { groupToolbar: { contentSelection: true } } }]) {
            expect(() => resolveEditorInteraction({ overrides } as any)).toThrowError(TypeError);
        }
        expect(() => resolveEditorInteraction({ preset: '__proto__' } as any)).toThrowError(TypeError);
        expect(resolveEditorInteraction({ overrides: { native: {}, plugins: { objectToolbar: {} } } }).overrides).toEqual({});
    });
});
