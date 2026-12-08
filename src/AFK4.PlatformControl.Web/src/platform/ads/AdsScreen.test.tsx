import { describe, expect, it, mock } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseOption } from '@afk4/ui/react/testing';
import { I18nProvider } from '@/i18n/I18nProvider';
import { ToastProvider } from '@/components/ui/toast';
import { PlatformApiError } from '@/api/platformTransport';
import type { AdComplaintDto, AdCampaignDto, AdCreativeDto, AdImpressionRowDto, AdvertiserDto, OrganizationSummary } from '@/api/types';
import type { AdsTab } from '@/routing/platformRoute';
import { AdsScreen, type AdsClient } from './AdsScreen';

const ADVERTISER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const CAMPAIGN_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

function advertiser(overrides: Partial<AdvertiserDto> = {}): AdvertiserDto {
  return {
    advertiserId: ADVERTISER_ID,
    name: 'Техномир',
    contact: 'Фаррух, +992 93 000 00 00',
    createdAtUtc: '2026-09-01T10:00:00Z',
    legalName: 'ООО «Техномир»',
    taxId: '123456789',
    address: 'Душанбе, пр. Рудаки, 1',
    ...overrides
  };
}

function creative(overrides: Partial<AdCreativeDto> = {}): AdCreativeDto {
  return {
    creativeId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    campaignId: CAMPAIGN_ID,
    title: 'Тахфиф ба ноутбукҳо',
    body: null,
    imageUrl: null,
    moderation: 'approved',
    rejectedReason: null,
    moderatedAtUtc: null,
    createdAtUtc: '2026-09-01T10:00:00Z',
    ...overrides
  };
}

// Даты с запасом в обе стороны: фаза кампании считается от «сейчас», и тест не должен стареть.
function campaign(overrides: Partial<AdCampaignDto> = {}): AdCampaignDto {
  return {
    campaignId: CAMPAIGN_ID,
    advertiserId: ADVERTISER_ID,
    advertiserName: 'Техномир',
    name: 'Осень в Техномире',
    category: 'electronics',
    startsAtUtc: '2020-01-01T00:00:00Z',
    endsAtUtc: '2099-01-01T00:00:00Z',
    cities: [],
    organizationIds: [],
    state: 'active',
    creatives: [creative(), creative({ creativeId: 'dddddddd-dddd-dddd-dddd-dddddddddddd', moderation: 'pending' })],
    createdAtUtc: '2026-09-01T10:00:00Z',
    updatedAtUtc: '2026-09-01T10:00:00Z',
    ...overrides
  };
}

const draftCampaign = campaign({
  campaignId: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
  name: 'Курсы программирования',
  category: 'education',
  state: 'draft',
  creatives: []
});

function reportRow(overrides: Partial<AdImpressionRowDto> = {}): AdImpressionRowDto {
  return {
    day: '2026-09-24',
    campaignId: CAMPAIGN_ID,
    campaignName: 'Осень в Техномире',
    creativeId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    creativeTitle: 'Скидка на ноутбуки',
    organizationId: '11111111-1111-1111-1111-111111111111',
    organizationName: 'Кибер Арена',
    branchId: '22222222-2222-2222-2222-222222222222',
    branchName: 'Центр',
    city: 'Душанбе',
    impressions: 1200,
    shownSeconds: 10800,
    ...overrides
  };
}

function makeClient(overrides: Partial<AdsClient> = {}): AdsClient {
  return {
    listComplaints: mock(async () => [] as AdComplaintDto[]),
    resolveComplaint: mock(async () => { throw new Error('not in this test'); }),
    listAdvertisers: mock(async () => [advertiser()]),
    createAdvertiser: mock(async () => advertiser()),
    updateAdvertiser: mock(async () => advertiser()),
    listCampaigns: mock(async () => [campaign(), draftCampaign]),
    createCampaign: mock(async () => campaign({ campaignId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' })),
    report: mock(async () => [reportRow(), reportRow({ day: '2026-09-23', impressions: 300, shownSeconds: 2700, branchName: 'Сино' })]),
    ...overrides
  };
}

function organizationSummary(organizationId: string, name: string): OrganizationSummary {
  return {
    organizationId, name,
    slug: name.toLowerCase(),
    status: 'active',
    planCode: 'starter',
    subscriptionStatus: 'active',
    branchCount: 1,
    recentErrorCount: 0,
    expiringOwnerInviteCount: 0,
    rolloutAttentionCount: 0,
    createdAtUtc: '2026-01-01T00:00:00Z',
    updatedAtUtc: '2026-01-01T00:00:00Z'
  };
}
const ORGANIZATION_A = organizationSummary('33333333-3333-3333-3333-333333333333', 'Кибер Арена');
const ORGANIZATION_B = organizationSummary('44444444-4444-4444-4444-444444444444', 'Геймзона');

function makeOrganizationsClient(organizations = [ORGANIZATION_A, ORGANIZATION_B]) {
  return { listOrganizations: mock(async () => organizations) };
}

function renderScreen(
  client: AdsClient,
  initialTab: AdsTab = 'campaigns',
  onOpenCampaign = mock((_id: string) => {}),
  organizationsClient = makeOrganizationsClient()
) {
  function Harness() {
    const [tab, setTab] = useState<AdsTab>(initialTab);
    return (
      <AdsScreen
        client={client}
        organizationsClient={organizationsClient}
        tab={tab}
        onTabChange={setTab}
        onOpenCampaign={onOpenCampaign}
      />
    );
  }
  render(
    <I18nProvider>
      <ToastProvider>
        <Harness />
      </ToastProvider>
    </I18nProvider>
  );
  return { onOpenCampaign };
}

function rowOf(name: string): HTMLElement {
  const row = screen.getAllByRole('row').find(candidate => candidate.querySelector('td')?.textContent === name);
  if (row === undefined) throw new Error(`no row for ${name}`);
  return row;
}

describe('AdsScreen — кампании', () => {
  it('показывает, крутится ли кампания и сколько креативов одобрено', async () => {
    const { onOpenCampaign } = renderScreen(makeClient());
    await screen.findByText('Осень в Техномире');

    const running = rowOf('Осень в Техномире');
    expect(within(running).getByText('Техномир')).toBeInTheDocument();
    expect(within(running).getByText('Электроника')).toBeInTheDocument();
    expect(within(running).getByText('Идёт')).toBeInTheDocument();
    expect(running).toHaveTextContent('Одобрено 1 из 2 · 1 ждёт проверки');

    const draft = rowOf('Курсы программирования');
    expect(within(draft).getByText('Обучение')).toBeInTheDocument();
    expect(within(draft).getByText('Черновик')).toBeInTheDocument();
    expect(within(draft).getByText('Креативов нет')).toBeInTheDocument();

    await userEvent.click(within(draft).getByRole('button', { name: 'Открыть' }));
    expect(onOpenCampaign).toHaveBeenCalledWith('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');
  });

  // Креатив ждёт проверки или снят с показа — кампания «запущена», а на ПК её нет.
  it('запущенную кампанию без одобренного креатива называет «нечего показывать»', async () => {
    renderScreen(makeClient({ listCampaigns: mock(async () => [campaign({ creatives: [creative({ moderation: 'pending' })] })]) }));
    await screen.findByText('Осень в Техномире');
    expect(within(rowOf('Осень в Техномире')).getByText('Нечего показывать')).toBeInTheDocument();
  });

  // Снятый с показа — история: «одобрено 1 из 2» считает только живые креативы.
  it('снятые с показа креативы в счёт не идут', async () => {
    const archivedAtUtc = '2026-09-20T00:00:00Z';
    renderScreen(makeClient({
      listCampaigns: mock(async () => [
        campaign({ creatives: [creative(), creative({ creativeId: 'dddddddd-dddd-dddd-dddd-dddddddddddd', archivedAtUtc })] }),
        { ...draftCampaign, state: 'active' as const, creatives: [creative({ archivedAtUtc })] }
      ])
    }));
    await screen.findByText('Осень в Техномире');

    expect(rowOf('Осень в Техномире')).toHaveTextContent('Одобрено 1 из 1');
    const allArchived = rowOf('Курсы программирования');
    expect(within(allArchived).getByText('Все креативы сняты с показа')).toBeInTheDocument();
    expect(within(allArchived).getByText('Нечего показывать')).toBeInTheDocument();
  });

  it('без рекламодателей ведёт сначала завести рекламодателя', async () => {
    const client = makeClient({ listCampaigns: mock(async () => []), listAdvertisers: mock(async () => []) });
    renderScreen(client);

    expect(await screen.findByText(/сначала заведите рекламодателя/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Новая кампания' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'К рекламодателям' }));

    expect(await screen.findByRole('button', { name: 'Новый рекламодатель' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Рекламодатели' })).toHaveAttribute('aria-selected', 'true');
  });

  it('заводит кампанию и открывает её страницу — следующий шаг там', async () => {
    const client = makeClient();
    const { onOpenCampaign } = renderScreen(client);
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });
    // Рекламодатель один — он уже выбран.
    expect(within(dialog).getByRole('combobox', { name: /^Рекламодатель/ })).toHaveTextContent('Техномир');
    await userEvent.type(within(dialog).getByLabelText(/^Название кампании/), '  Зима ');
    chooseOption(within(dialog).getByRole('combobox', { name: /^Категория/ }), 'Связь и интернет');
    await userEvent.type(within(dialog).getByLabelText(/^Города/), 'Душанбе, Худжанд');
    // Разрешение Минздрава нужно только «Здоровью и красоте» — у связи этого поля нет.
    expect(within(dialog).queryByLabelText(/^Номер разрешения Минздрава/)).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^В рекламе есть цена или условия/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(client.createCampaign).toHaveBeenCalledTimes(1));
    const request = (client.createCampaign as ReturnType<typeof mock>).mock.calls[0][0] as Parameters<AdsClient['createCampaign']>[0];
    expect(request).toMatchObject({
      advertiserId: ADVERTISER_ID,
      name: 'Зима',
      category: 'telecom',
      cities: ['Душанбе', 'Худжанд'],
      organizationIds: [],
      compliance: { permitNumber: null, distanceSelling: false, requiresCertification: false, containsOffer: true }
    });
    expect(new Date(request.endsAtUtc).getTime() - new Date(request.startsAtUtc).getTime()).toBe(30 * 24 * 60 * 60 * 1000);
    await waitFor(() => expect(onOpenCampaign).toHaveBeenCalledWith('ffffffff-ffff-ffff-ffff-ffffffffffff'));
  });

  // Раньше клубы нацеливались вставкой id из адресной строки в textarea — опечатка отправлялась
  // молча. Теперь их выбирают из списка по имени, как рекламодателя рядом.
  it('нацеливает кампанию на клубы по имени, а не по id', async () => {
    const client = makeClient();
    renderScreen(client);
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });
    await userEvent.type(within(dialog).getByLabelText(/^Название кампании/), 'Только для своих');

    await within(dialog).findByRole('checkbox', { name: 'Кибер Арена' });
    // Фильтр сужает список до совпадающих по имени — вторая площадка перестаёт быть видна.
    await userEvent.type(within(dialog).getByPlaceholderText('Найти клуб по имени'), 'Арена');
    expect(within(dialog).getByRole('checkbox', { name: 'Кибер Арена' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('checkbox', { name: 'Геймзона' })).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Кибер Арена' }));
    // Очищаем фильтр, чтобы отметить и вторую площадку — обе должны остаться выбранными разом.
    await userEvent.clear(within(dialog).getByPlaceholderText('Найти клуб по имени'));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Геймзона' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(client.createCampaign).toHaveBeenCalledTimes(1));
    const request = (client.createCampaign as ReturnType<typeof mock>).mock.calls[0][0] as Parameters<AdsClient['createCampaign']>[0];
    expect(request.organizationIds).toEqual([ORGANIZATION_A.organizationId, ORGANIZATION_B.organizationId]);
  });

  it('отказ загрузки списка клубов в форме кампании называет причину и позволяет повторить', async () => {
    const failingOrganizations = {
      listOrganizations: mock()
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValueOnce([ORGANIZATION_A])
    };
    renderScreen(makeClient(), 'campaigns', mock((_id: string) => {}), failingOrganizations);
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });

    await within(dialog).findByText('Список клубов не загрузился');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Повторить' }));

    await within(dialog).findByRole('checkbox', { name: 'Кибер Арена' });
  });

  it('в списке категорий — здоровье, финансы и социальная реклама; у каждой сказано условие закона', async () => {
    renderScreen(makeClient());
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });
    const category = within(dialog).getByRole('combobox', { name: /^Категория/ });
    fireEvent.click(category);
    expect(screen.getByRole('option', { name: 'Здоровье и красота' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Финансы' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Социальная реклама' })).toBeInTheDocument();
    fireEvent.click(category);

    chooseOption(category, 'Финансы');
    expect(within(dialog).getByText(/без обещаний доходности/)).toBeInTheDocument();
    chooseOption(category, 'Социальная реклама');
    expect(within(dialog).getByText(/Без брендов и товарных знаков/)).toBeInTheDocument();
  });

  // Ст. 17: лекарства без рецепта, медтехника, БАД и косметика — только с разрешением Минздрава.
  it('«Здоровье и красота» не уходит без номера разрешения Минздрава', async () => {
    const client = makeClient();
    renderScreen(client);
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });
    await userEvent.type(within(dialog).getByLabelText(/^Название кампании/), 'Витамины');
    chooseOption(within(dialog).getByRole('combobox', { name: /^Категория/ }), 'Здоровье и красота');
    const permit = within(dialog).getByLabelText(/^Номер разрешения Минздрава/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    expect(client.createCampaign).not.toHaveBeenCalled();
    expect(within(dialog).getByText('Для «Здоровья и красоты» нужен номер разрешения Минздрава.')).toBeInTheDocument();
    expect(permit).toHaveFocus();

    await userEvent.type(permit, ' № 123/45 ');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Продажа на расстоянии/ }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Товар подлежит обязательной сертификации/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(client.createCampaign).toHaveBeenCalledTimes(1));
    const request = (client.createCampaign as ReturnType<typeof mock>).mock.calls[0][0] as Parameters<AdsClient['createCampaign']>[0];
    expect(request).toMatchObject({
      category: 'health_beauty',
      compliance: { permitNumber: '№ 123/45', distanceSelling: true, requiresCertification: true, containsOffer: false }
    });
  });

  it('отказ сервера «нужно разрешение» называет словами', async () => {
    const client = makeClient({
      createCampaign: mock(async () => {
        throw new PlatformApiError(400, 'Health and beauty ads need a Ministry of Health permit number.', { code: 'ad_permit_required' });
      })
    });
    renderScreen(client);
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });
    await userEvent.type(within(dialog).getByLabelText(/^Название кампании/), 'Витамины');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Для «Здоровья и красоты» нужен номер разрешения Минздрава.');
    expect(alert).not.toHaveTextContent('Ministry of Health');
  });

  it('не отправляет кампанию, которая кончается раньше, чем начинается, и говорит это у поля', async () => {
    const client = makeClient();
    renderScreen(client);
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });
    await userEvent.type(within(dialog).getByLabelText(/^Название кампании/), 'Зима');
    const ends = within(dialog).getByLabelText('Конец');
    fireEvent.change(ends, { target: { value: '2020-01-01T10:00' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    expect(client.createCampaign).not.toHaveBeenCalled();
    expect(within(dialog).getByText('Конец должен быть позже начала.')).toBeInTheDocument();
    expect(ends).toHaveAttribute('aria-invalid', 'true');
    expect(ends).toHaveFocus();
  });

  it('отказ сервера показывает своей фразой и не закрывает форму', async () => {
    const client = makeClient({
      createCampaign: mock(async () => {
        throw new PlatformApiError(400, 'Advertiser was not found.', { code: 'ad_invalid' });
      })
    });
    renderScreen(client);
    await screen.findByText('Осень в Техномире');

    await userEvent.click(screen.getByRole('button', { name: 'Новая кампания' }));
    const dialog = screen.getByRole('dialog', { name: 'Новая кампания' });
    await userEvent.type(within(dialog).getByLabelText(/^Название кампании/), 'Зима');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Сервер не принял данные');
    expect(alert).not.toHaveTextContent('Advertiser was not found');
    expect(within(dialog).getByLabelText(/^Название кампании/)).toHaveValue('Зима');
  });

  it('при сбое загрузки даёт повторить', async () => {
    let calls = 0;
    const client = makeClient({
      listCampaigns: mock(async () => {
        calls += 1;
        if (calls === 1) throw new PlatformApiError(500, 'boom');
        return [campaign()];
      })
    });
    renderScreen(client);

    expect(await screen.findByText('Не удалось загрузить кампании')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Осень в Техномире')).toBeInTheDocument();
  });
});

describe('AdsScreen — рекламодатели', () => {
  it('показывает реквизиты и контакт как внутренний и заводит рекламодателя', async () => {
    const client = makeClient();
    renderScreen(client, 'advertisers');
    await screen.findByText('Фаррух, +992 93 000 00 00');
    expect(screen.getByRole('columnheader', { name: 'Контакт (для платформы)' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Наименование' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'ИНН' })).toBeInTheDocument();
    const row = rowOf('Техномир');
    expect(within(row).getByText('ООО «Техномир»')).toBeInTheDocument();
    expect(within(row).getByText('123456789')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Новый рекламодатель' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый рекламодатель' });
    expect(within(dialog).getByText(/Клубы и игроки этого не видят/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/^Название/), ' Сомон Телеком ');
    await userEvent.type(within(dialog).getByLabelText(/^Наименование по документам/), 'ООО «Сомон Телеком»');
    // ИНН часто вставляют с разбивкой — пробелы уберутся сами.
    await userEvent.type(within(dialog).getByLabelText(/^ИНН/), '020 012 345');
    await userEvent.type(within(dialog).getByLabelText(/^Адрес/), 'Душанбе, ул. Айни, 24');
    await userEvent.type(within(dialog).getByLabelText(/^Контакт \(только для платформы\)/), 'Отдел рекламы, ads@somon.tj');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(client.createAdvertiser).toHaveBeenCalledWith({
      name: 'Сомон Телеком',
      contact: 'Отдел рекламы, ads@somon.tj',
      legalName: 'ООО «Сомон Телеком»',
      taxId: '020012345',
      address: 'Душанбе, ул. Айни, 24'
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(client.listAdvertisers).toHaveBeenCalledTimes(2);
  });

  // Ст. 14(1): при продаже на расстоянии карточка печатает наименование, ИНН и адрес продавца.
  it('без наименования, ИНН и адреса не сохраняет и говорит это у полей', async () => {
    const client = makeClient();
    renderScreen(client, 'advertisers');
    await screen.findByText('Фаррух, +992 93 000 00 00');

    await userEvent.click(screen.getByRole('button', { name: 'Новый рекламодатель' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый рекламодатель' });
    await userEvent.type(within(dialog).getByLabelText(/^Название/), 'Сомон Телеком');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    expect(client.createAdvertiser).not.toHaveBeenCalled();
    expect(within(dialog).getByText('Укажите наименование по документам.')).toBeInTheDocument();
    expect(within(dialog).getByText('Укажите ИНН.')).toBeInTheDocument();
    expect(within(dialog).getByText('Укажите адрес.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Наименование по документам/)).toHaveFocus();

    const taxId = within(dialog).getByLabelText(/^ИНН/);
    await userEvent.type(taxId, '12345');
    expect(within(dialog).getByText('ИНН: от 9 до 14 цифр, без букв.')).toBeInTheDocument();
    expect(taxId).toHaveAttribute('aria-invalid', 'true');
  });

  it('рекламодатель без реквизитов помечен, а правка просит их заполнить', async () => {
    const client = makeClient({ listAdvertisers: mock(async () => [advertiser({ legalName: '', taxId: '', address: '' })]) });
    renderScreen(client, 'advertisers');
    await screen.findByText('Фаррух, +992 93 000 00 00');

    const row = rowOf('Техномир');
    expect(within(row).getByText('Реквизиты не заполнены')).toBeInTheDocument();
    expect(within(row).getByText('—')).toBeInTheDocument();

    await userEvent.click(within(row).getByRole('button', { name: 'Изменить' }));
    const dialog = screen.getByRole('dialog', { name: 'Изменить рекламодателя' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
    expect(client.updateAdvertiser).not.toHaveBeenCalled();
    expect(within(dialog).getByText('Укажите ИНН.')).toBeInTheDocument();
  });

  it('правка сохраняет рекламодателя по id вместе с реквизитами', async () => {
    const client = makeClient();
    renderScreen(client, 'advertisers');
    await screen.findByText('Фаррух, +992 93 000 00 00');

    await userEvent.click(within(rowOf('Техномир')).getByRole('button', { name: 'Изменить' }));
    const dialog = screen.getByRole('dialog', { name: 'Изменить рекламодателя' });
    expect(within(dialog).getByLabelText(/^Наименование по документам/)).toHaveValue('ООО «Техномир»');
    const contact = within(dialog).getByLabelText(/^Контакт \(только для платформы\)/);
    await userEvent.clear(contact);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(client.updateAdvertiser).toHaveBeenCalledWith(ADVERTISER_ID, {
      name: 'Техномир',
      contact: null,
      legalName: 'ООО «Техномир»',
      taxId: '123456789',
      address: 'Душанбе, пр. Рудаки, 1'
    }));
  });
});

describe('AdsScreen — отчёт', () => {
  it('показывает строки за последние 30 дней и итог', async () => {
    const client = makeClient();
    renderScreen(client, 'report');

    await screen.findByText('Сино');
    const [query] = (client.report as ReturnType<typeof mock>).mock.calls[0] as [Parameters<AdsClient['report']>[0]];
    expect(query.campaignId).toBeNull();
    expect((Date.parse(query.to) - Date.parse(query.from)) / (24 * 60 * 60 * 1000)).toBe(29);

    const first = screen.getAllByRole('row').find(row => row.textContent?.includes('Центр'));
    expect(first).toHaveTextContent('2026-09-24');
    expect(first).toHaveTextContent('Кибер Арена');
    expect(first).toHaveTextContent('Душанбе');
    const total = screen.getByText('Итого').closest('tr');
    expect(total).not.toBeNull();
    // 1 200 + 300 показов, 10 800 + 2 700 секунд; разделитель разрядов — узкий пробел локали.
    expect(total!.textContent?.replace(/\s/g, '')).toBe('Итого150013500');
  });

  it('фильтр по кампании уходит на сервер, а пустой ответ предлагает сбросить фильтр', async () => {
    const client = makeClient({
      report: mock(async (query: Parameters<AdsClient['report']>[0]) => (query.campaignId === null ? [reportRow()] : []))
    });
    renderScreen(client, 'report');
    await screen.findByText('Центр');
    const campaign = screen.getByRole('combobox', { name: /^Кампания/ });

    // Кампании подгружаются отдельным запросом: список открыт, пока пункт не появится.
    fireEvent.click(campaign);
    // Фильтр срабатывает сразу, без кнопки «Показать».
    fireEvent.click(await screen.findByRole('option', { name: 'Курсы программирования' }));

    expect(await screen.findByText('У этой кампании за эти дни показов нет.')).toBeInTheDocument();
    const lastCall = (client.report as ReturnType<typeof mock>).mock.calls.at(-1) as [Parameters<AdsClient['report']>[0]];
    expect(lastCall[0].campaignId).toBe('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee');

    await userEvent.click(screen.getByRole('button', { name: 'Сбросить фильтр' }));
    expect(await screen.findByText('Центр')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /^Кампания/ })).toHaveTextContent('Все кампании');
  });

  it('период длиннее 92 дней не отправляет и говорит почему', async () => {
    const client = makeClient();
    renderScreen(client, 'report');
    await screen.findByText('Центр');

    fireEvent.change(screen.getByLabelText('Первый день'), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText('Последний день'), { target: { value: '2026-09-01' } });

    expect(screen.getByRole('alert')).toHaveTextContent('Период: не длиннее 92 дней.');
    expect(client.report).toHaveBeenCalledTimes(1);
  });

  it('без показов говорит, когда ждать свежие', async () => {
    renderScreen(makeClient({ report: mock(async () => []) }), 'report');
    expect(await screen.findByText(/^За эти дни показов нет\. ПК присылают показы раз в час/)).toBeInTheDocument();
  });
});

describe('AdsScreen — жалобы', () => {
  // Клуб снять рекламу не может — решает платформа: жалоба видна, закрывается ответом.
  it('показывает открытую жалобу клуба и закрывает её ответом', async () => {
    const complaint: AdComplaintDto = {
      complaintId: 'd1', organizationId: 'o1', organizationName: 'Кибер Арена', campaignId: CAMPAIGN_ID, campaignName: 'Осень',
      creativeId: 'c1', creativeTitle: 'Тахфиф ба ноутбукҳо', advertiser: 'Техномир', reason: 'minors', comment: 'Ночью у детей',
      reportedBy: 'Шерзод', createdAtUtc: '2026-09-26T10:00:00Z', resolvedAtUtc: null, resolution: null, creativeArchived: false
    };
    const client = makeClient({
      listComplaints: mock(async () => [complaint]),
      resolveComplaint: mock(async () => ({ ...complaint, resolvedAtUtc: '2026-09-26T11:00:00Z', resolution: 'Сняли' }))
    });
    const onOpenCampaign = mock(() => {});
    render(
      <I18nProvider><ToastProvider>
        <AdsScreen client={client} organizationsClient={makeOrganizationsClient()} tab="complaints" onTabChange={() => {}} onOpenCampaign={onOpenCampaign} />
      </ToastProvider></I18nProvider>
    );

    expect(await screen.findByText('Кибер Арена')).toBeInTheDocument();
    expect(screen.getByText('Не подходит детям')).toBeInTheDocument();
    expect(screen.getByText('Ночью у детей')).toBeInTheDocument();
    // У открытой жалобы на виду — ответ, а кампания — в «⋯» строки.
    await userEvent.click(screen.getByRole('button', { name: /^Ещё действия/ }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Открыть кампанию' }));
    expect(onOpenCampaign).toHaveBeenCalledWith(CAMPAIGN_ID);

    await userEvent.click(screen.getByRole('button', { name: 'Закрыть жалобу' }));
    const dialog = screen.getByRole('dialog', { name: 'Закрыть жалобу' });
    const close = within(dialog).getByRole('button', { name: 'Закрыть жалобу' });
    expect(close).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Ответ клубу'), 'Сняли');
    await userEvent.click(close);
    await waitFor(() => expect(client.resolveComplaint).toHaveBeenCalledWith('d1', 'Сняли'));
  });
});
