import { TestBed } from '@angular/core/testing';
import { Edges } from './edges';

afterEach(() => localStorage.clear());

it('is on at first and remembers the choice', () => {
  expect(TestBed.inject(Edges).on()).toBe(true);
  TestBed.inject(Edges).set(false);
  expect(TestBed.inject(Edges).on()).toBe(false);
  TestBed.resetTestingModule();
  expect(TestBed.inject(Edges).on()).toBe(false);
  TestBed.inject(Edges).set(true);
  TestBed.resetTestingModule();
  expect(TestBed.inject(Edges).on()).toBe(true);
});
