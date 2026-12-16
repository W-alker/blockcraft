export class MarkdownStreamSession {
  private text = ""
  private version = 0
  private finalized = false

  append(chunk: string): boolean {
    if (!chunk) {
      return false
    }
    this.text += chunk
    this.version += 1
    this.finalized = false
    return true
  }

  replace(markdown: string): boolean {
    if (markdown === this.text && this.version > 0) {
      return false
    }
    this.text = markdown
    this.version += 1
    this.finalized = false
    return true
  }

  finish() {
    this.finalized = true
  }

  destroy() {
    this.text = ""
    this.version = 0
    this.finalized = false
  }

  getText() {
    return this.text
  }

  getVersion() {
    return this.version
  }

  isFinalized() {
    return this.finalized
  }
}

