import { describe, expect, it } from 'bun:test';
import { parseMapPoint } from './mapPoint';

describe('parseMapPoint', () => {
  it('reads latitude and longitude from a Google Maps link', () => {
    expect(parseMapPoint('https://www.google.com/maps/place/Dushanbe/@38.5598,68.787,17z/data=x')).toEqual({ latitude: 38.5598, longitude: 68.787 });
    expect(parseMapPoint('https://www.google.com/maps/place/X/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d38.5611!4d68.7803')).toEqual({ latitude: 38.5611, longitude: 68.7803 });
    expect(parseMapPoint('https://maps.google.com/?q=38.5598,68.787')).toEqual({ latitude: 38.5598, longitude: 68.787 });
  });

  it('swaps the order for Yandex and 2GIS, which write longitude first', () => {
    expect(parseMapPoint('https://yandex.ru/maps/?ll=68.787%2C38.5598&z=16')).toEqual({ latitude: 38.5598, longitude: 68.787 });
    expect(parseMapPoint('https://yandex.tj/maps/?pt=68.787,38.5598')).toEqual({ latitude: 38.5598, longitude: 68.787 });
    expect(parseMapPoint('https://2gis.ru/dushanbe?m=68.787,38.5598/16')).toEqual({ latitude: 38.5598, longitude: 68.787 });
  });

  it('accepts two plain numbers and refuses anything else', () => {
    expect(parseMapPoint('38.5598, 68.787')).toEqual({ latitude: 38.5598, longitude: 68.787 });
    expect(parseMapPoint('ул. Рудаки 10')).toBeNull();
    expect(parseMapPoint('120, 68')).toBeNull();
    expect(parseMapPoint('')).toBeNull();
  });
});
