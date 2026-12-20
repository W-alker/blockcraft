import type { Mock } from "vitest";
import { PaginationConfig } from '../../framework/modules/pagination/pagination.types';
import { exportPrintPagesToPdf } from './document-pdf-exporter';
import { PrintPages } from './print-paginator';

describe('exportPrintPagesToPdf host backend', () => {
    const config: PaginationConfig = { pageSize: 'A4' };

    function createPages(): PrintPages & {
        dispose: Mock;
    } {
        const container = document.createElement('div');
        container.className = 'bc-print-root';
        document.body.appendChild(container);
        const dispose = vi.fn().mockName('dispose').mockImplementation(() => container.remove());
        return {
            container,
            pages: [],
            pageCount: 2,
            pageWidthCss: '210mm',
            pageHeightCss: '297mm',
            pageWidthPx: 793,
            pageHeightPx: 1123,
            pageWidthPt: 595,
            pageHeightPt: 842,
            layoutRevision: 7,
            warnings: [],
            dispose,
        };
    }

    it('prints the default browser path through the top-level mirror', async () => {
        const pages = createPages();
        const print = vi.spyOn(window, 'print').mockImplementation(() => {
            queueMicrotask(() => window.dispatchEvent(new Event('afterprint')));
        });

        const result = await exportPrintPagesToPdf(pages, config, 'report.pdf');

        expect(print).toHaveBeenCalledTimes(1);
        expect(result.output).toBe('browser-print');
        expect(result.status).toBe('completed');
        expect(pages.dispose).toHaveBeenCalledTimes(1);
        expect(document.querySelector('.bc-print-mirror')).toBeNull();
        expect(document.head.querySelector('[data-bc-print-mirror-style]')).toBeNull();
    });

    it('calls the backend while the current-page print mirror is mounted', async () => {
        const pages = createPages();
        const backend = vi.fn().mockName('backend').mockImplementation(async (context) => {
            expect(context.suggestedName).toBe('report.pdf');
            expect(context.pageCount).toBe(2);
            expect(context.layoutRevision).toBe(7);
            expect(context.printRoot.classList.contains('bc-print-mirror')).toBe(true);
            expect(document.head.querySelector('[data-bc-print-mirror-style]')).not.toBeNull();
            return { status: 'saved' as const, path: '/tmp/report.pdf' };
        });

        const result = await exportPrintPagesToPdf(pages, config, 'report.pdf', { backend });

        expect(result).toEqual(expect.objectContaining({
            output: 'host',
            status: 'saved',
            path: '/tmp/report.pdf',
            pageCount: 2,
            layoutRevision: 7,
        }));
        expect(pages.dispose).toHaveBeenCalledTimes(1);
        expect(document.head.querySelector('[data-bc-print-mirror-style]')).toBeNull();
    });

    it('wraps host errors and still disposes the print surface', async () => {
        const pages = createPages();
        const backend = vi.fn().mockName('backend').mockRejectedValue(new Error('native failure'));

        await expect(exportPrintPagesToPdf(pages, config, 'report.pdf', { backend })).rejects.toEqual(expect.objectContaining({ code: 'host-print-failed' }));

        expect(pages.dispose).toHaveBeenCalledTimes(1);
        expect(document.head.querySelector('[data-bc-print-mirror-style]')).toBeNull();
    });
});
