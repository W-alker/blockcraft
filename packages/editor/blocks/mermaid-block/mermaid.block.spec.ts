import {MermaidBlockComponent} from "./mermaid.block";
import {MermaidBlockSchema} from "./index";
import {
  isLightCssColor,
  renderMermaidWithTheme,
  resetMermaidThemeStateForTesting,
  resolveMermaidRenderTheme,
} from "./mermaid-theme";
import type {IBlockSnapshot} from "../../framework";
import mermaid from "mermaid";

describe("MermaidBlockComponent preview errors", () => {
  let block: any;
  let source: string;
  let render: jasmine.Spy;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>valid graph</text></svg>';

  beforeEach(() => {
    resetMermaidThemeStateForTesting();
    source = 'flowchart TD\nA-->B';
    block = Object.create(MermaidBlockComponent.prototype);
    spyOnProperty(block, 'props', 'get').and.returnValue({mode: 'graph'});
    block.graphContainer = document.createElement('div');
    block.cdr = {markForCheck: jasmine.createSpy('markForCheck')};
    block.previewGeneration = 0;
    block.graphScale = 1;
    block._renderedTextContent = '';
    block._renderedTheme = null;
    block.previewRenderFailed = false;
    spyOn(block, 'getGraphDefinition').and.callFake(() => source);
    spyOn(mermaid, 'initialize');
    render = spyOn(mermaid, 'render').and.resolveTo({svg, diagramType: 'flowchart'});
  });

  it('reports the first failure and clears it when valid source renders', async () => {
    render.and.rejectWith(new Error('Parse error'));
    await block.renderGraph(true);
    expect(block.previewRenderFailed).toBeTrue();
    expect(block.cdr.markForCheck).toHaveBeenCalled();

    render.and.resolveTo({svg, diagramType: 'flowchart'});
    await block.renderGraph(true);
    expect(block.previewRenderFailed).toBeFalse();
    expect(block.graphContainer.textContent).toBe('valid graph');
  });

  it('preserves the previous SVG and clears the error when restoring its source without rerendering', async () => {
    await block.renderGraph(true);
    const previousSvg = block.graphContainer.firstElementChild;
    source = 'flowchart TD\nA[broken';
    render.and.rejectWith(new Error('Parse error'));
    await block.renderGraph(true);
    expect(block.previewRenderFailed).toBeTrue();
    expect(block.graphContainer.firstElementChild).toBe(previousSvg);

    source = 'flowchart TD\nA-->B';
    await block.renderGraph(true);
    expect(block.previewRenderFailed).toBeFalse();
    expect(render).toHaveBeenCalledTimes(2);
    expect(block.graphContainer.firstElementChild).toBe(previousSvg);
  });

  it('clears the error and previous SVG for empty source', async () => {
    await block.renderGraph(true);
    block.previewRenderFailed = true;
    source = '  \n';
    await block.renderGraph(true);
    expect(block.previewRenderFailed).toBeFalse();
    expect(block.graphContainer.childElementCount).toBe(0);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('ignores an older failure after a newer render succeeds for the same source', async () => {
    let reject!: (reason: Error) => void;
    render.and.returnValue(new Promise((_, fail) => { reject = fail; }));
    const pending = block.renderGraph(true);
    render.and.resolveTo({svg, diagramType: 'flowchart'});
    await block.renderGraph(true);
    reject(new Error('old failure'));
    await pending;
    expect(block.previewRenderFailed).toBeFalse();
    expect(block.graphContainer.textContent).toBe('valid graph');
  });

  for (const change of ['source', 'fullscreen', 'destroy']) {
    it(`ignores a pending failure after ${change} changes`, async () => {
      let reject!: (reason: Error) => void;
      render.and.returnValue(new Promise((_, fail) => { reject = fail; }));
      const pending = block.renderGraph(true);
      if (change === 'source') source = 'flowchart TD\nA-->C';
      if (change === 'fullscreen') block.visualSession = {};
      if (change === 'destroy') block.destroyed = true;
      reject(new Error('stale failure'));
      await pending;
      expect(block.previewRenderFailed).toBeFalse();
      expect(block.cdr.markForCheck).not.toHaveBeenCalled();
    });
  }
});

describe("MermaidBlockSchema", () => {
  it("declares the generated source child for model-first validation", () => {
    const snapshot = MermaidBlockSchema.createSnapshot(
      "text",
      "flowchart LR\n  A --> B",
    );

    expect(MermaidBlockSchema.metadata.includeChildren).toEqual([
      "mermaid-textarea",
    ]);
    expect(snapshot.children).toHaveSize(1);
    const source = snapshot.children[0] as IBlockSnapshot;
    expect(source.flavour).toBe("mermaid-textarea");
    expect(source.children).toEqual([
      {insert: "flowchart LR\n  A --> B"},
    ]);
  });
});

describe("MermaidBlockComponent preview selection gate", () => {
  const makeBlock = (selection: any) => {
    const block = Object.create(MermaidBlockComponent.prototype) as MermaidBlockComponent;
    (block as any)._native = {
      id: "mermaid-1",
      flavour: "mermaid",
      nodeType: 0,
      props: {},
      children: [],
    };
    (block as any).doc = {
      selection: {
        value: selection,
      },
    };
    (block as any).graphContainer = document.createElement("div");
    return block;
  };

  const makeEvent = () => ({
    stopPropagation: jasmine.createSpy("stopPropagation"),
    preventDefault: jasmine.createSpy("preventDefault"),
  } as unknown as MouseEvent);

  it("does not consume preview clicks while the mermaid block only has a gap cursor", async () => {
    const block = makeBlock({
      isInSameBlock: true,
      start: {blockId: "mermaid-1", type: "gap", side: "after"},
      anchor: {blockId: "mermaid-1", type: "gap", side: "after"},
      head: {blockId: "mermaid-1", type: "gap", side: "after"},
    });
    const event = makeEvent();

    await block.onPreviewGraph(event);

    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("consumes preview clicks only for an explicitly selected mermaid block", async () => {
    const block = makeBlock({
      isInSameBlock: true,
      start: {blockId: "mermaid-1", type: "selected"},
      anchor: {blockId: "mermaid-1", type: "selected"},
      head: {blockId: "mermaid-1", type: "selected"},
    });
    const event = makeEvent();

    await block.onPreviewGraph(event);

    expect(event.stopPropagation).toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("does not open or consume the separate graph preview while already fullscreen", async () => {
    const block = makeBlock({
      isInSameBlock: true,
      start: {blockId: "mermaid-1", type: "selected"},
      anchor: {blockId: "mermaid-1", type: "selected"},
      head: {blockId: "mermaid-1", type: "selected"},
    }) as MermaidBlockComponent & any;
    block.expansionController = {isExpanded: true};
    const event = makeEvent();

    await block.onPreviewGraph(event);

    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe("MermaidBlockComponent fullscreen delegation", () => {
  it("reflects and toggles the shared in-place fullscreen controller", () => {
    const block = Object.create(MermaidBlockComponent.prototype) as MermaidBlockComponent & any;
    block.expansionController = {
      isExpanded: true,
      toggle: jasmine.createSpy("toggle"),
    };

    expect(block.isFullscreen).toBe(true);
    block.toggleFullscreen();
    expect(block.expansionController.toggle).toHaveBeenCalledTimes(1);
  });
});

describe("MermaidBlockComponent theme synchronization", () => {
  let block: any;
  let initializeSpy: jasmine.Spy;
  let renderSpy: jasmine.Spy;
  let currentTheme: string;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>themed graph</text></svg>';

  beforeEach(() => {
    resetMermaidThemeStateForTesting();
    currentTheme = 'light';
    block = Object.create(MermaidBlockComponent.prototype);
    spyOnProperty(block, 'props', 'get').and.returnValue({mode: 'graph'});
    block.doc = {
      get theme() { return currentTheme; },
    };
    block.zone = {runOutsideAngular: (fn: () => void) => fn()};
    block.graphContainer = document.createElement('div');
    block.cdr = {markForCheck: jasmine.createSpy('markForCheck')};
    block.previewGeneration = 0;
    block.graphScale = 1;
    block.isIntersecting = true;
    block._renderedTextContent = '';
    block._renderedTheme = null;
    block.previewRenderFailed = false;
    spyOn(block, 'getGraphDefinition').and.returnValue('flowchart LR\nA-->B');
    initializeSpy = spyOn(mermaid, 'initialize');
    renderSpy = spyOn(mermaid, 'render').and.resolveTo({svg, diagramType: 'flowchart'});
  });

  afterEach(() => {
    resetMermaidThemeStateForTesting();
  });

  it("initializes Mermaid with dark theme when doc is dark and rerenders on theme toggle", async () => {
    currentTheme = 'dark';
    await block.renderGraph(true);

    expect(initializeSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      startOnLoad: false,
      suppressErrorRendering: true,
      theme: 'dark',
    }));
    expect(renderSpy).toHaveBeenCalledTimes(1);

    // Same source and same theme hits the render cache without re-rendering.
    await block.renderGraph(true);
    expect(renderSpy).toHaveBeenCalledTimes(1);

    // Switching back to light re-initializes Mermaid with default theme and re-renders.
    currentTheme = 'light';
    block.onThemeChange();
    await Promise.resolve();
    await Promise.resolve();

    expect(initializeSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      theme: 'default',
    }));
    expect(renderSpy).toHaveBeenCalledTimes(2);
  });

  it("refreshes the active visual editor session when theme changes while expanded", () => {
    const refreshTheme = jasmine.createSpy('refreshTheme');
    block.visualSession = {refreshTheme};

    currentTheme = 'dark';
    block.onThemeChange();

    expect(refreshTheme).toHaveBeenCalledTimes(1);
    expect(renderSpy).not.toHaveBeenCalled();
  });

  it("keeps default light Mermaid theme on local light-paper hosts inside dark windows", () => {
    const host = document.createElement('div');
    host.style.setProperty('--bc-bg-primary', '#FFFFFF');
    document.body.appendChild(host);
    try {
      expect(resolveMermaidRenderTheme('dark', host)).toBe('default');
      host.style.setProperty('--bc-bg-primary', '#2b2d38');
      expect(resolveMermaidRenderTheme('dark', host)).toBe('dark');
      expect(isLightCssColor('#fff')).toBeTrue();
      expect(isLightCssColor('rgb(255, 255, 255)')).toBeTrue();
      expect(isLightCssColor('#2b2d38')).toBeFalse();
    } finally {
      host.remove();
    }
  });

  it("serializes cross-theme concurrent renders so dark and light themes do not collide", async () => {
    let finishDark!: (value: {svg: string; diagramType: string}) => void;
    renderSpy.and.callFake(() => new Promise(resolve => { finishDark = resolve; }));

    const darkPromise = renderMermaidWithTheme('g-dark', 'flowchart LR\nA-->B', 'dark');
    expect(initializeSpy).toHaveBeenCalledTimes(1);
    expect(initializeSpy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({theme: 'dark'}));

    const lightPromise = renderMermaidWithTheme('g-light', 'flowchart LR\nA-->B', 'default');
    // Light render must wait until dark finishes before flipping global Mermaid theme.
    expect(initializeSpy).toHaveBeenCalledTimes(1);

    renderSpy.and.resolveTo({svg, diagramType: 'flowchart'});
    finishDark({svg, diagramType: 'flowchart'});
    await darkPromise;
    await lightPromise;

    expect(initializeSpy).toHaveBeenCalledTimes(2);
    expect(initializeSpy.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({theme: 'default'}));
  });
});
