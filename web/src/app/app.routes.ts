import { inject } from '@angular/core';
import { Router, type Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'jobs' },
  {
    path: 'jobs',
    title: 'Jobs · slicer',
    loadComponent: () => import('./jobs/jobs-page').then((m) => m.JobsPage),
    children: [
      { path: 'new', loadComponent: () => import('./jobs/job-page').then((m) => m.JobPage) },
      { path: ':id', loadComponent: () => import('./jobs/job-page').then((m) => m.JobPage) },
    ],
  },
  {
    path: 'files',
    title: 'Files · slicer',
    loadComponent: () => import('./files/files-page').then((m) => m.FilesPage),
    children: [
      { path: ':id', loadComponent: () => import('./files/file-page').then((m) => m.FilePage) },
    ],
  },
  {
    path: 'printer',
    title: 'Printer · slicer',
    loadComponent: () => import('./printer/printer-page').then((m) => m.PrinterPage),
  },
  {
    path: 'printer/new',
    title: 'New printer · slicer',
    loadComponent: () => import('./printer/printer-form').then((m) => m.PrinterForm),
  },
  {
    path: 'printer/checks',
    title: 'Checks · slicer',
    loadComponent: () => import('./checks/prints-page').then((m) => m.CheckedPrintsPage),
  },
  {
    path: 'printer/checks/print',
    title: 'Checks · slicer',
    loadComponent: () => import('./checks/checks-page').then((m) => m.ChecksPage),
  },
  {
    path: 'printer/:name/edit',
    title: 'Printer · slicer',
    loadComponent: () => import('./printer/printer-form').then((m) => m.PrinterForm),
  },
  {
    path: 'spools',
    title: 'Spools · slicer',
    loadComponent: () => import('./spools/spools-page').then((m) => m.SpoolsPage),
    children: [
      { path: 'new', loadComponent: () => import('./spools/spool-form').then((m) => m.SpoolForm) },
      { path: ':id', loadComponent: () => import('./spools/spool-form').then((m) => m.SpoolForm) },
    ],
  },
  {
    path: 'profiles',
    title: 'Profiles · slicer',
    loadComponent: () => import('./profiles/profiles-page').then((m) => m.ProfilesPage),
    children: [
      {
        path: 'filament/:name/calibration',
        loadComponent: () =>
          import('./calibration/calibration-page').then((m) => m.CalibrationPage),
      },
      {
        path: ':kind/:name',
        loadComponent: () => import('./profiles/profile-editor').then((m) => m.ProfileEditor),
      },
    ],
  },
  {
    path: 'settings',
    title: 'Settings · slicer',
    loadComponent: () => import('./settings/settings-page').then((m) => m.SettingsPage),
    children: [
      {
        path: '',
        pathMatch: 'full',
        // Next to the list there is room for the first page. On a phone the list comes first.
        canActivate: [
          () =>
            !matchMedia('(min-width: 64rem)').matches ||
            inject(Router).parseUrl('/settings/account'),
        ],
        children: [],
      },
      {
        path: 'account',
        loadComponent: () => import('./settings/account-page').then((m) => m.AccountPage),
      },
      {
        path: 'notifications',
        loadComponent: () =>
          import('./settings/notifications-page').then((m) => m.NotificationsPage),
      },
      {
        path: 'agents',
        loadComponent: () => import('./settings/agents-page').then((m) => m.AgentsPage),
      },
      {
        path: 'monitoring',
        loadComponent: () => import('./settings/monitoring-page').then((m) => m.MonitoringPage),
      },
      {
        path: 'cleanup',
        loadComponent: () => import('./settings/cleanup-page').then((m) => m.CleanupPage),
      },
      {
        path: 'activity',
        loadComponent: () => import('./settings/log-page').then((m) => m.LogPage),
      },
      {
        path: 'developer',
        loadComponent: () => import('./settings/developer-page').then((m) => m.DeveloperPage),
      },
    ],
  },
  // Old addresses, also in notifications that nobody has opened yet.
  { path: 'account', redirectTo: 'settings' },
  { path: 'account/activity', redirectTo: 'settings/activity' },
  {
    path: 'prints/:id',
    title: 'Print request · slicer',
    loadComponent: () => import('./prints/print-request-page').then((m) => m.PrintRequestPage),
  },
  {
    path: 'controls/:id',
    title: 'Printer request · slicer',
    loadComponent: () => import('./prints/control-request-page').then((m) => m.ControlRequestPage),
  },
  // Shown by App without the shell. Known here so the address survives signing in.
  { path: 'connect', children: [] },
  { path: '**', redirectTo: 'jobs' },
];
