import {Pipe} from "@angular/core";

@Pipe({
  name: 'scaleRatio',
})
export class ScaleRatioPipe {
  transform(ratio: number) {
    return ratio.toFixed(2)
  }
}
