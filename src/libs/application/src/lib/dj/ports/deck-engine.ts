import { InjectionToken } from '@angular/core';
import type { EngineLog, TimeSource } from '@sidablist/core';

/** The clock the host's timing reads — a hand's release, the grid's taps — so its timings agree. */
export const ENGINE_TIME = new InjectionToken<TimeSource>('ENGINE_TIME');

/** Where the DJ package's warnings and errors go. */
export const ENGINE_LOG = new InjectionToken<EngineLog>('ENGINE_LOG');
