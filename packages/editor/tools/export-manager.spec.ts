import { PaginationPdfResult } from './export';
import { RevisionConflictError } from '../framework';
import { PaginationPlugin } from '../plugins/pagination';
import { DocExportManager } from './export-manager';

describe('DocExportManager pagination PDF', () => {
    it('exports JSON from the clean revision projection without traversing the root view', async () => {
        const snapshot = {
            id: 'root',
            flavour: 'root',
            nodeType: 'block',
            props: {},
            meta: {},
            children: [],
        };
        const projectFinalSnapshot = vi.fn().mockName('projectFinalSnapshot').mockReturnValue(snapshot);
        const rootToSnapshot = vi.fn().mockName('toSnapshot');
        const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:blockcraft-test');
        const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
        const doc = {
            revisions: { projectFinalSnapshot },
            root: { toSnapshot: rootToSnapshot },
            plugins: [],
        } as unknown as BlockCraft.Doc;

        await new DocExportManager(doc).exportToJson('document.json');

        expect(projectFinalSnapshot).toHaveBeenCalledTimes(1);
        expect(rootToSnapshot).not.toHaveBeenCalled();
        expect(createObjectURL).toHaveBeenCalled();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:blockcraft-test');
        expect(click).toHaveBeenCalledTimes(1);
    });

    it('rethrows revision conflicts from clean HTML and Markdown exports', async () => {
        const conflict = new RevisionConflictError('存在修订冲突', ['r1'], ['c1']);
        const projectFinalSnapshot = vi.fn().mockName('projectFinalSnapshot').mockImplementation(() => { throw conflict; });
        const fromSnapshot = vi.fn().mockName('fromSnapshot');
        const doc = {
            revisions: { projectFinalSnapshot },
            injector: {
                get: () => ({ getAdapter: () => ({ fromSnapshot }) }),
            },
            logger: { error: vi.fn().mockName('error') },
            plugins: [],
        } as unknown as BlockCraft.Doc;
        const manager = new DocExportManager(doc);

        await expect(manager.exportToHtml('document.html')).rejects.toEqual(conflict);
        await expect(manager.exportToMarkdown('document.md')).rejects.toEqual(conflict);

        expect(projectFinalSnapshot).toHaveBeenCalledTimes(2);
        expect(fromSnapshot).not.toHaveBeenCalled();
    });

    it('delegates the host backend to the pagination plugin without taking another snapshot', async () => {
        const plugin = new PaginationPlugin();
        const expected: PaginationPdfResult = {
            output: 'host',
            status: 'saved',
            path: '/tmp/report.pdf',
            pageCount: 1,
            warnings: [],
        };
        vi.spyOn(plugin, 'exportToPdf').mockResolvedValue(expected);
        const doc = {
            plugins: [plugin],
            root: { toSnapshot: vi.fn().mockName('toSnapshot') },
        } as unknown as BlockCraft.Doc;
        const backend = vi.fn().mockName('backend');

        const result = await new DocExportManager(doc).exportToPdf('report.pdf', { backend });

        expect(result).toBe(expected);
        expect(plugin.exportToPdf).toHaveBeenCalledTimes(1);
        expect(plugin.exportToPdf).toHaveBeenCalledWith('report.pdf', expect.objectContaining({ backend }));
        expect(doc.root.toSnapshot).not.toHaveBeenCalled();
    });

    it('passes an explicit pagination override through as a reflow request', async () => {
        const plugin = new PaginationPlugin();
        const expected: PaginationPdfResult = {
            output: 'browser-print',
            status: 'completed',
            pageCount: 1,
            warnings: [],
        };
        vi.spyOn(plugin, 'exportToPdf').mockResolvedValue(expected);
        const doc = { plugins: [plugin] } as unknown as BlockCraft.Doc;

        await new DocExportManager(doc).exportToPdf('report.pdf', {
            pagination: { pageSize: 'Letter', orientation: 'landscape' },
        });

        expect(plugin.exportToPdf).toHaveBeenCalledTimes(1);

        expect(plugin.exportToPdf).toHaveBeenCalledWith('report.pdf', expect.objectContaining({
            pagination: { pageSize: 'Letter', orientation: 'landscape' },
        }));
    });

    it('keeps printPdf as a browser-print compatibility alias', async () => {
        const plugin = new PaginationPlugin();
        const expected: PaginationPdfResult = {
            output: 'browser-print',
            status: 'completed',
            pageCount: 1,
            warnings: [],
        };
        vi.spyOn(plugin, 'exportToPdf').mockResolvedValue(expected);
        const doc = { plugins: [plugin] } as unknown as BlockCraft.Doc;

        const result = await new DocExportManager(doc).printPdf({ pdfPageSize: 'A4' });

        expect(result).toBe(expected);
        expect(plugin.exportToPdf).toHaveBeenCalledTimes(1);
        expect(plugin.exportToPdf).toHaveBeenCalledWith('document.pdf', expect.objectContaining({ pagination: { pageSize: 'A4' } }));
    });
});
