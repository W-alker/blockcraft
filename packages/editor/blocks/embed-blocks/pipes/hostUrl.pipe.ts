import {Pipe} from "@angular/core";

@Pipe({
  name: 'hostUrl',
})
export class HostUrlPipe {
  transform(url: string): string {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  }
}
