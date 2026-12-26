import { Component, inject, computed, ChangeDetectionStrategy } from '@angular/core';

import { DeviceStore } from '@teensyrom-nx/application';
import { PlayerDeviceContainerComponent } from './player-device-container/player-device-container.component';
import { EmptyStateMessageComponent } from '@teensyrom-nx/ui/components';

@Component({
  selector: 'lib-player-view',
  imports: [PlayerDeviceContainerComponent, EmptyStateMessageComponent],
  templateUrl: './player-view.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './player-view.component.scss',
})
export class PlayerViewComponent {
  readonly deviceStore = inject(DeviceStore);

  readonly enabledDevices = computed(() => this.deviceStore.usableDevices());
}
