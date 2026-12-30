import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NAV_ITEMS } from './navigation.constants';
import { NavItem } from './navigation-item.model';

@Injectable({
  providedIn: 'root',
})
export class NavigationService {
  private _router = inject(Router);
  private _navItems = signal<NavItem[]>(NAV_ITEMS);

  navItems = this._navItems.asReadonly();

  navigateTo(navItem: NavItem) {
    if (navItem.route) {
      this._router.navigate([navItem.route]);
    }
  }
}
