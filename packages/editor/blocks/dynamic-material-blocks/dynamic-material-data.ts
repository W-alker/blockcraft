import {InjectionToken} from '@angular/core'
import type {Observable} from 'rxjs'
import type {
  DocWeatherData,
  DocWeatherQuery,
  DocWeatherTone,
} from '../../framework/services/weather.service'

/** @deprecated Use DocWeatherTone from the dedicated weather service. */
export type WeatherTone = DocWeatherTone
/** @deprecated Use DocWeatherData from the dedicated weather service. */
export type WeatherData = DocWeatherData
/** @deprecated Use DocWeatherQuery from the dedicated weather service. */
export type WeatherDataRequest = DocWeatherQuery

/** @deprecated Provide DOC_WEATHER_SERVICE_TOKEN instead. */
export interface DynamicMaterialDataPort {
  weather: {get(request?: WeatherDataRequest): Observable<WeatherData>}
}

/** @deprecated Provide DOC_WEATHER_SERVICE_TOKEN instead. */
export const DYNAMIC_MATERIAL_DATA =
  new InjectionToken<DynamicMaterialDataPort>('DYNAMIC_MATERIAL_DATA')

export {
  readFrozenPersonCardData,
  type FrozenPersonCardData,
} from '@ccc/blockcraft/snapshot-viewer/specs'
