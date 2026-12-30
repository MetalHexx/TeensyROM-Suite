import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { NavigationService } from './navigation.service';
import { NAV_ITEMS } from './navigation.constants';
import type { NavItem } from './navigation-item.model';

describe('NavService', () => {
  let service: NavigationService;
  let router: Partial<Router>;

  beforeEach(() => {
    router = { navigate: vi.fn() };
    TestBed.configureTestingModule({
      providers: [NavigationService, { provide: Router, useValue: router }],
    });
    service = TestBed.inject(NavigationService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should have navItems equal to NAV_ITEMS', () => {
    expect(service.navItems()).toEqual(NAV_ITEMS);
  });

  it('should navigate when navItem has a route', () => {
    const navItem: NavItem = { name: 'Test', icon: 'test', route: '/test' };
    service.navigateTo(navItem);
    expect(router.navigate).toHaveBeenCalledWith(['/test']);
  });

  it('should not navigate when navItem has no route', () => {
    const navItem: NavItem = { name: 'Test', icon: '', route: '' };
    service.navigateTo(navItem);
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
