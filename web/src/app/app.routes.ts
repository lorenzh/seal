import { inject } from '@angular/core';
import { Router, type Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'jobs' },
  {
    path: 'jobs',
    title: 'Jobs · Seal',
    loadComponent: () => import('./jobs/jobs-page').then((m) => m.JobsPage),
    children: [
      { path: 'new', loadComponent: () => import('./jobs/job-page').then((m) => m.JobPage) },
      { path: ':id', loadComponent: () => import('./jobs/job-page').then((m) => m.JobPage) },
    ],
  },
  {
    path: 'files',
    title: 'Files · Seal',
    loadComponent: () => import('./files/files-page').then((m) => m.FilesPage),
    children: [
      { path: ':id', loadComponent: () => import('./files/file-page').then((m) => m.FilePage) },
    ],
  },
  {
    path: 'printer',
    title: 'Printer · Seal',
    loadComponent: () => import('./printer/printer-page').then((m) => m.PrinterPage),
  },
  {
    path: 'printer/checks',
    title: 'Checks · Seal',
    loadComponent: () => import('./checks/prints-page').then((m) => m.CheckedPrintsPage),
  },
  {
    path: 'printer/checks/print',
    title: 'Checks · Seal',
    loadComponent: () => import('./checks/checks-page').then((m) => m.ChecksPage),
  },
  {
    path: 'spools',
    title: 'Spools · Seal',
    loadComponent: () => import('./spools/spools-page').then((m) => m.SpoolsPage),
    children: [
      { path: 'new', loadComponent: () => import('./spools/spool-form').then((m) => m.SpoolForm) },
      { path: ':id', loadComponent: () => import('./spools/spool-form').then((m) => m.SpoolForm) },
    ],
  },
  {
    path: 'profiles',
    title: 'Profiles · Seal',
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
    title: 'Settings · Seal',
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
        path: 'appearance',
        loadComponent: () => import('./settings/appearance-page').then((m) => m.AppearancePage),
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
        path: 'mcp',
        loadComponent: () => import('./settings/mcp-page').then((m) => m.McpPage),
      },
      {
        path: 'printers',
        loadComponent: () => import('./settings/printers-page').then((m) => m.PrintersPage),
      },
      {
        path: 'printers/new',
        loadComponent: () => import('./settings/printer-form').then((m) => m.PrinterForm),
      },
      {
        path: 'printers/:name/edit',
        loadComponent: () => import('./settings/printer-form').then((m) => m.PrinterForm),
      },
      {
        path: 'cameras',
        loadComponent: () => import('./settings/cameras-page').then((m) => m.CamerasPage),
      },
      {
        path: 'cameras/new',
        loadComponent: () => import('./settings/camera-form').then((m) => m.CameraForm),
      },
      {
        path: 'cameras/printer/:name',
        loadComponent: () =>
          import('./settings/built-in-camera-page').then((m) => m.BuiltInCameraPage),
      },
      {
        path: 'cameras/:id',
        loadComponent: () => import('./settings/camera-form').then((m) => m.CameraForm),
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
  { path: 'printer/new', redirectTo: 'settings/printers/new' },
  { path: 'printer/:name/edit', redirectTo: 'settings/printers/:name/edit' },
  {
    path: 'prints/:id',
    title: 'Print request · Seal',
    loadComponent: () => import('./prints/print-request-page').then((m) => m.PrintRequestPage),
  },
  {
    path: 'controls/:id',
    title: 'Printer request · Seal',
    loadComponent: () => import('./prints/control-request-page').then((m) => m.ControlRequestPage),
  },
  // Shown by App without the shell. Known here so the address survives signing in.
  { path: 'connect', children: [] },
  { path: '**', redirectTo: 'jobs' },
];
