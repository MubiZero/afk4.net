import { describe, expect, it } from 'bun:test';
import { isWellFormedPin, keepPinDigits } from './pinPolicy';

describe('ПИН-код входа', () => {
  it('принимает шесть цифр и отвергает всё остальное', () => {
    expect(isWellFormedPin('123456')).toBe(true);
    expect(isWellFormedPin('12345')).toBe(false);
    expect(isWellFormedPin('1234567')).toBe(false);
    expect(isWellFormedPin('12345a')).toBe(false);
    expect(isWellFormedPin('1234 6')).toBe(false);
    expect(isWellFormedPin('')).toBe(false);
    // Арабо-индийские цифры выглядят цифрами, но сервер их не примет — и поле не должно.
    expect(isWellFormedPin('٦٦٦٦٦٦')).toBe(false);
  });

  it('оставляет в поле только цифры и только шесть', () => {
    expect(keepPinDigits('12ab34cd56ef78')).toBe('123456');
    expect(keepPinDigits('Passw0rd!')).toBe('0');
    expect(keepPinDigits('1 2 3')).toBe('123');
    expect(keepPinDigits('٦٦٦')).toBe('');
  });
});
