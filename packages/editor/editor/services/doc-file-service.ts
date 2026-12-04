import {DocAttachmentInfo, DocFileService, UploadProgressCallback, DocFileUploadOptions} from "../../framework";
import {Injectable} from "@angular/core";
import Viewer from "viewerjs";

const LOCAL_URL_PREFIX = '__blockcraft_local__:'

@Injectable()
export class MyDocFileService extends DocFileService {
  private _objectURLMap = new Map<string, { file: File; nativeURL: string }>()

  private _maxSize = 60 * 1024 * 1024 // 60MB

  uploadImg(file: File, onProgress?: UploadProgressCallback, options?: DocFileUploadOptions): Promise<string> {
    return this._simulateUpload(onProgress, () => this._createNativeObjectURL(file), options?.signal)
  }

  uploadVideo(file: File, onProgress?: UploadProgressCallback, options?: DocFileUploadOptions): Promise<DocAttachmentInfo> {
    return this._simulateUpload(onProgress, () => ({
      name: file.name,
      size: file.size,
      type: file.type,
      url: this._createNativeObjectURL(file),
    }), options?.signal)
  }

  uploadAttachment(file: File, onProgress?: UploadProgressCallback, options?: DocFileUploadOptions): Promise<DocAttachmentInfo> {
    return this._simulateUpload(onProgress, () => ({
      name: file.name,
      size: file.size,
      type: file.type,
      url: this._createNativeObjectURL(file),
    }), options?.signal)
  }

  createObjectURL(file: File): string {
    const nativeURL = URL.createObjectURL(file)
    const key = LOCAL_URL_PREFIX + nativeURL
    this._objectURLMap.set(key, { file, nativeURL })
    return key
  }

  getFileByObjectURL(url: string): File | undefined {
    return this._objectURLMap.get(url)?.file
  }

  getFilePreviewURLByObjectURL(url: string): string {
    return this._objectURLMap.get(url)?.nativeURL ?? url.replace(LOCAL_URL_PREFIX, '')
  }

  removeObjectURL(url: string): void {
    const entry = this._objectURLMap.get(url)
    if (entry) {
      URL.revokeObjectURL(entry.nativeURL)
      this._objectURLMap.delete(url)
    }
  }

  isLocalObjectURL(url: string): boolean {
    return url.startsWith(LOCAL_URL_PREFIX)
  }

  isOverMaxSize(size: number): boolean {
    return size > this._maxSize
  }

  previewAttachment() {
  }

  previewImg(options: Record<string, unknown>): void {
    const el = options['el']
    const title = options['title']
    if (el instanceof HTMLElement) {
      const img = el instanceof HTMLImageElement ? el : el.querySelector('img')
      if (!img) return
      const viewer = new Viewer(el, {
        title: [0, () => (typeof title === 'string') ? title : img.src],
        inline: false,
        zIndex: 2000,
        ready: () => {
          viewer.show()
        },
        stop: () => {
          viewer.destroy()
        },
        toolbar: {
          prev: 0,
          next: 0,
          zoomIn: 4,
          zoomOut: 4,
          oneToOne: 4,
          reset: 4,
          play: {
            show: 0,
            size: 'large',
          },
          rotateLeft: 4,
          rotateRight: 4,
          flipHorizontal: 4,
          flipVertical: 4,
        },
        ...options
      })
    }
  }

  private _simulateUpload<T>(onProgress: UploadProgressCallback | undefined, fn: () => T, signal?: AbortSignal, ms = 2000): Promise<T> {
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let interval: ReturnType<typeof setInterval> | undefined
      const cleanup = () => {
        clearTimeout(timer)
        clearInterval(interval)
        signal?.removeEventListener('abort', abort)
      }
      const abort = () => {
        cleanup()
        reject(new DOMException('Upload aborted', 'AbortError'))
      }
      if (signal?.aborted) { abort(); return }
      signal?.addEventListener('abort', abort, {once: true})
      if (!onProgress) {
        timer = setTimeout(() => { cleanup(); resolve(fn()) }, ms)
        return
      }

      const steps = 20
      const stepMs = ms / steps
      let step = 0

      interval = setInterval(() => {
        step++
        onProgress(Math.min(Math.round((step / steps) * 100), 99))
        if (step >= steps) {
          cleanup()
          onProgress(100)
          resolve(fn())
        }
      }, stepMs)
    })
  }

  private _createNativeObjectURL(file: File): string {
    return URL.createObjectURL(file)
  }
}
