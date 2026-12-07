// =========================================================
// 놓을 위치: src/components/order/NewOrderForm.tsx
//
// 주문 등록. (기능명세서 §4.2, 시안 data-page="order-new")
//
// 구성 — 시안의 카드 순서를 그대로 따릅니다.
//   ① 환자정보 (이름 · 요청시한 · 주문유형 · 치과)
//   ② 보철선택 + 임플란트 모델 + 치식선택
//   ③ 제작옵션 · 기타 요청사항 (2열)
//   ④ 스캔/쉐이드 파일
//   ⑤ 주문완료
//
// ★ 입력 순서는 ① 종류 → ② 재료 → ③ 쉐이드 → ④ 치식 입니다 (§4.2).
//   앞 단계가 비면 치아를 눌러도 등록되지 않고 무엇이 빠졌는지 알려 줍니다.
// =========================================================

'use client';

import { submitAttachIncomingScan, getScanUploadState } from '@/server/actions/incoming-scan';
import { sameClinicName } from '@/server/domain/device-link';
import { readDxd } from '@/lib/dxd-read';
import type { DxdCase } from '@/server/domain/dxd';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import PatientPicker, { type Patient } from '@/components/order/PatientPicker';
import ClinicSelect, { type ClinicOption } from '@/components/order/ClinicSelect';
import OrderSection, { SECTION_ICON } from '@/components/order/OrderSection';
import ProductionOptionPanel from '@/components/order/ProductionOptionPanel';
import LeaveGuard from '@/components/order/LeaveGuard';
import DueDatePicker from '@/components/order/DueDatePicker';
import type { HolidayMap } from '@/server/domain/holiday';
import ShadeButton from '@/components/order/ShadeButton';
import ScanDropZone from '@/components/order/ScanDropZone';
import ToothChart from '@/components/dental/ToothChart';
import ProsthesisSummary from '@/components/dental/ProsthesisSummary';
import ImplantModelDialog from '@/components/dental/ImplantPicker/ImplantModelDialog';
import {
  submitAddImplantFavorite,
  submitRemoveImplantFavorite,
} from '@/server/actions/implant';
import { submitOrder, submitUpdateOrder } from '@/server/actions/order';
import { uploadOrderFiles } from '@/lib/upload';
import UploadToast, { type UploadState } from '@/components/order/UploadToast';
import {
  type ProsthesisCatalog,
  getMaterials,
  colorOfType,
  allowsGingival,
  requiresShade,
  isBridgeable,
  buildAbbr,
} from '@/server/domain/prosthesis';
import {
  AUTO_PARTNER_TYPES,
  addPlacement,
  teethNeedingCompanion,
  unpairedAutoTooth,
  type Placement,
} from '@/server/domain/duplicate';
import { lockedOrderType, ORDERABLE_TYPES } from '@/server/domain/order-type';
import {
  EMPTY_SHADE,
  formatShade,
  SHADE_SYSTEMS,
  type ToothShade,
  type ShadeSystemCode,
} from '@/server/domain/shade';
import {
  EMPTY_SELECTION,
  formatSelection,
  isComplete as implantComplete,
  type ImplantCatalog,
  type ImplantSelection,
} from '@/server/domain/implant';
import { ORDER_TYPE_LABEL } from '@/lib/format/order';
import type { ToothPlacement } from '@/server/domain/bridge';
import type { SummaryLine } from '@/server/domain/summary';
import type { ImplantFavorite } from '@/server/repositories/implant';
import type { ProductionOptionGroup } from '@/server/repositories/production-option';
import type { OptionPreset } from '@/server/repositories/option-preset';
import type { IsoDate } from '@/server/domain/week';
import type { DueDatePolicy } from '@/server/domain/due-date';
import type { OrderFormInitial } from '@/components/order/orderFormInitial';
import { useToast } from '@/components/ui/Toast';

interface Entry extends ToothPlacement {
  shadeSystem: string;
  shade: ToothShade;
  implant: ImplantSelection;
  /** 치은포셀린. 휠클릭으로 붙였다 뗍니다 */
  hasGingival: boolean;
}

/**
 * 화면에서 고를 수 있는 주문유형 — domain/order-type 의 ORDERABLE_TYPES.
 * 리페어는 주문상세의 별도 신청 경로로 들어옵니다.
 * with_model · model_only 는 옛 주문에만 남아 있어 목록에서 뺍니다.
 * ★ 아날로그는 아직 준비 중이라 빠져 있습니다 (2026-10-15). 여는 곳은 그 한 줄입니다.
 */
const ORDER_TYPES = ORDERABLE_TYPES;

export interface NewOrderFormProps {
  clinicName: string;
  /**
   * 어느 치과의 주문인가. 디자인센터 주문등록에서 고릅니다.
   *
   * ★ 주면 환자 찾기가 이 치과 안으로 좁혀집니다.
   *   디자인센터 계정은 거래처 치과 **전부**의 환자를 읽을 수 있어,
   *   안 좁히면 남의 치과 환자가 후보로 뜹니다.
   */
  clinicOrgId?: string;
  /**
   * 고를 수 있는 치과. 디자인센터 화면에서만 옵니다.
   * 치과 계정에는 자기 이름이 글자로 박혀 있어 고를 것이 없습니다.
   */
  clinics?: ClinicOption[];
  /** 돌아갈 곳. 디자인센터는 자기 주문목록으로 갑니다 */
  basePath?: string;
  /**
   * 요청시한을 어디까지 고를 수 있는가.
   * 디자인센터('free')는 오늘부터입니다 — 전화로 들어온 건에는 이미
   * 약속된 날짜가 있어, 4영업일을 강요하면 실제와 다른 날을 적게 됩니다.
   */
  dueDatePolicy?: DueDatePolicy;
  today: IsoDate;
  defaultDue: IsoDate;
  /** 쉬는 날. 요청시한 달력이 이걸로 막습니다 (디자인센터 휴일 화면) */
  holidays?: HolidayMap;
  implantCatalog: ImplantCatalog;
  implantFavorites: ImplantFavorite[];
  optionGroups: ProductionOptionGroup[];
  optionPresets: OptionPreset[];
  /** 제품탭에서 켜 둔 보철 종류·재료. 새 제품을 넣으면 여기로 따라 들어옵니다 */
  prosthesisCatalog: ProsthesisCatalog;
  /**
   * 고칠 주문. 주면 수정 모드가 됩니다.
   * 접수 상태에서만 넘어옵니다 — 재스캔은 파일만 바꿉니다 (설계서 §2.1 C-4).
   */
  initial?: OrderFormInitial;
  /**
   * 구강스캐너에서 올라온 스캔 (사용자 요청 2026-10-02).
   *
   * ★ 주면 환자 이름이 채워진 채로 열리고, 등록이 끝나는 순간 이 스캔이 주문에 붙습니다.
   *   파일을 다시 올리지 않습니다 — 저장소 안에서 옮깁니다 (actions/incoming-scan).
   */
  /**
   * 스캐너 회사 쪽에 들어온 **주문**에서 가져온 것 (사용자 요청 2026-10-05).
   *
   * ★ 스캔 파일이 아니라 **주문서**입니다. DS Core·메딧은 치과가 보낸 주문에
   *   환자·치식·제품·마감일이 실려 옵니다. 그것을 미리 채워 두고, 사람은
   *   확인만 합니다.
   * ★ 치식은 **저절로 안 넣습니다.** 재료를 모르는 채로 찍으면 값이 틀립니다 —
   *   단추를 누를 때 넣습니다 (incomingScan 과 같은 규칙).
   */
  fromOrder?: {
    /** 저쪽 주문 번호 — 화면에 그대로 보여 줍니다 */
    ref: string;
    /** 'DS Core' · 'Medit' */
    source: string;
    patientName: string;
    teeth: number[];
    /** 알아본 보철 종류 (재료는 안 옵니다) */
    typeCode: string | null;
    /** 'YYYY-MM-DD' */
    due: string | null;
  };
  incomingScan?: {
    id: string;
    patientName: string;
    chartNo: string;
    fileName: string;
    teeth: number[];
    /** 파일 안에 적힌 치과명 — 우리 이름과 다르면 알립니다 */
    clinicNameInFile: string;
    /** 한 케이스의 파일 수 (Medit 은 상악·하악·교합으로 여럿) */
    fileCount: number;
    /** 'pending' 이면 아직 올라오는 중입니다 (창을 먼저 띄웠습니다) */
    uploadStatus: string;
  };
}

/**
 * 주문등록 껍데기.
 *
 * ★ 같은 주소로 이동하면 리액트가 컴포넌트를 죽이지 않습니다.
 *   '새 주문 등록' 도, 사이드바에서 주문등록을 다시 누르는 것도
 *   같은 주소라 지난 주문이 그대로 남아 있었습니다.
 *
 *   키를 갈아 끼워 통째로 새로 태어나게 합니다. 칸이 늘어나도
 *   초기화를 빠뜨릴 일이 없습니다 — 하나하나 지우지 않으니까요.
 */
export default function NewOrderForm(props: NewOrderFormProps) {
  const [generation, setGeneration] = useState(0);

  return (
    <OrderFormBody
      key={generation}
      {...props}
      onStartOver={() => setGeneration((g) => g + 1)}
    />
  );
}

function OrderFormBody({
  onStartOver,
  clinicName,
  clinicOrgId,
  clinics,
  basePath = '/clinic/orders',
  dueDatePolicy = 'standard',
  today,
  defaultDue,
  holidays = {},
  implantCatalog,
  implantFavorites,
  optionGroups,
  optionPresets,
  prosthesisCatalog,
  initial,
  incomingScan,
  fromOrder,
}: NewOrderFormProps & { onStartOver: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const editing = Boolean(initial);

  // ---------- 환자정보 ----------
  // 적힌 글자와, 그 글자가 실제 환자와 맞아떨어졌을 때의 환자.
  // 안 맞아도 주문은 나갑니다 — 이름만 적고 지나가는 경우가 더 많습니다.
  const [patientText, setPatientText] = useState(
    initial?.patientText ?? incomingScan?.patientName ?? fromOrder?.patientName ?? '',
  );
  const [patient, setPatient] = useState<Patient | null>(null);
  /*
    ★ 저쪽 주문의 마감일을 그대로 씁니다 (2026-10-05). 모양이 아니면 버립니다 —
      달력이 못 읽는 글자가 들어가면 화면이 깨집니다.
  */
  const fromDue = /^\d{4}-\d{2}-\d{2}$/.test(fromOrder?.due ?? '') ? (fromOrder!.due as IsoDate) : null;
  const [dueDate, setDueDate] = useState<IsoDate>(initial?.dueDate ?? fromDue ?? defaultDue);
  const [orderType, setOrderType] = useState<string>(initial?.orderType ?? 'modelless');

  // ---------- 보철선택 ----------
  /*
    ★ 저쪽 주문이 알려 준 종류가 **지금 제품표에 있을 때만** 미리 고릅니다.
      없는 코드를 넣으면 재료 칸이 비어 아무것도 못 찍습니다.
  */
  const firstType = prosthesisCatalog[0]?.code ?? 'crown';
  const presetType =
    fromOrder?.typeCode && prosthesisCatalog.some((t) => t.code === fromOrder.typeCode)
      ? fromOrder.typeCode
      : firstType;

  const [typeCode, setTypeCode] = useState<string>(presetType);
  const [materialCode, setMaterialCode] = useState(getMaterials(prosthesisCatalog, presetType)[0]?.code ?? '');
  const [shadeSystem, setShadeSystem] = useState<ShadeSystemCode>('vita_classic');
  const [shade, setShade] = useState<ToothShade>(EMPTY_SHADE);
  const [implant, setImplant] = useState<ImplantSelection>(EMPTY_SELECTION);
  const [shadeOpen, setShadeOpen] = useState(false);
  /**
   * 쉐이드 없이 먼저 누른 치아.
   *
   * ★ 원래 순서는 종류 → 재료 → 쉐이드 → 치식 이지만
   *   치식부터 누르는 사람이 많습니다. 그때 쫓아내지 않고
   *   쉐이드창을 대신 띄운 뒤, 고르고 나면 그 치아에 바로 찍어 줍니다.
   */
  const [pendingTooth, setPendingTooth] = useState<number | null>(null);
  /** 열려 있는 모델 팝업 — 'pick' 은 이번 주문용, 'favorite' 은 즐겨찾기 등록 */
  const [modelDialog, setModelDialog] = useState<'pick' | 'favorite' | null>(null);

  // ---------- 치식선택 ----------
  const [isPontic, setIsPontic] = useState(false);
  /*
    ★ 「FlowTemp 함께」 (사용자 요청 2026-10-19 — "치과에서 FlowTemp 같이 주문할 때 버튼").
      켜 두면 크라운을 찍을 때 같은 치아에 FlowTemp 가 같이 올라갑니다. 보철선택에서
      FlowTemp 를 따로 고르고 치아를 한 번 더 찍는 수고를 없앱니다.
  */
  const [withAuto, setWithAuto] = useState(false);
  const [entries, setEntries] = useState<Entry[]>(initial?.entries ?? []);
  // ★ 저장된 묶음에서 되읽은 값으로 시작합니다 (2026-10-12)
  const [severedKeys, setSeveredKeys] = useState<string[]>(initial?.severedKeys ?? []);

  // ---------- 제작옵션 · 나머지 ----------
  const [options, setOptions] = useState<Record<string, string>>(() => {
    const defaults = Object.fromEntries(
      optionGroups
        .map((g) => [g.id, (g.values.find((v) => v.isDefault) ?? g.values[0])?.id])
        .filter(([, v]) => Boolean(v)) as [string, string][],
    );
    // 저장된 값이 있으면 덮어씁니다. 못 찾은 줄은 기본값 그대로 둡니다
    return { ...defaults, ...(initial?.options ?? {}) };
  });
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  /**
   * 손으로 올린 dxd 에서 읽은 것 (사용자 요청 2026-10-02).
   *
   * ★ 스캐너 PC 올리미가 없는 치과도 있고, 있어도 나중에 손으로 올릴 때가
   *   있습니다. 그때도 주문서가 똑같이 채워져야 합니다 — 올리미가 하는 일을
   *   브라우저가 그대로 합니다 (lib/dxd-read).
   */
  const [fileCase, setFileCase] = useState<DxdCase | null>(null);

  /**
   * 올라온 스캔이 다 올라왔는가 (2026-10-06).
   *
   * ★ 주문등록 창은 **올리기가 끝나기 전에** 뜹니다. 그래야 치과가 기다리지
   *   않습니다. 치식·쉐이드를 고르는 사이에 뒤에서 올라오고, 대개 고르는 쪽이
   *   더 오래 걸려 기다릴 일이 없습니다.
   */
  const [scanReady, setScanReady] = useState(incomingScan?.uploadStatus === 'uploaded');

  /*
    ★ 다 올라왔는지 2초마다 물어봅니다. 다 되면 묻기를 멈춥니다 —
      켜 둔 채로 두면 주문서를 오래 쓰는 동안 쓸데없이 계속 두드립니다.
  */
  useEffect(() => {
    if (!incomingScan || scanReady) return;

    let alive = true;
    const timer = setInterval(async () => {
      const state = await getScanUploadState(incomingScan.id);
      if (!alive) return;
      if (state !== 'pending') {
        setScanReady(true);
        clearInterval(timer);
      }
    }, 2000);

    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [incomingScan, scanReady]);


  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState('');
  /** 오른쪽 위 업로드 알림. 큰 스캔 파일이 되고 있는지 보여 줍니다 */
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [error, setError] = useState('');
  // ★ 같은 스캔으로 이미 넣은 주문 — 띠가 아니라 창으로 알립니다 (사용자 지적 2026-12-07, "위생사가 뭐야 하고 끌 것 같다")
  const [sameScan, setSameScan] = useState<{ orderId: string; orderNo: string; teeth: number[] } | null>(null);
  // ★ 오류가 뜨면 그 띠를 화면 가운데로 — 스크롤 밖에 떠서 못 보는 일이 없게 (2026-11-13)
  useEffect(() => {
    if (!error) return;
    document.getElementById('order-form-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [error]);
  const [hint, setHint] = useState('');
  const [createdOrderId, setCreatedOrderId] = useState<string | null>(null);
  const [createdOrderNo, setCreatedOrderNo] = useState('');

  /** 주문완료를 한 번이라도 눌렀는가. 누르기 전에는 빈 칸을 지적하지 않습니다 */
  const [showProblems, setShowProblems] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);

  /** 다 끝난 주문. 주문번호를 보여 주고 다음 할 일을 고르게 합니다 */
  const [done, setDone] = useState<{ orderId: string; orderNo: string } | null>(null);

  const materials = getMaterials(prosthesisCatalog, typeCode);
  const isImplant = typeCode === 'implant';

  /*
    ★ 재료가 **하나뿐이면** 고르는 줄을 안 보여 줍니다 (2026-10-15, FlowTemp).
      종류를 고르면 첫 재료가 저절로 잡히므로(changeType) 고를 것이 없습니다.
      보이면 치과는 '이것도 골라야 하나' 하고, 재료 이름(내부용)이 그대로
      드러납니다. 재료는 안에 남습니다 — 가격·쉐이드 여부가 재료에 붙어 있고,
      지난 주문들이 그 재료를 가리킵니다.
  */
  const showMaterials = materials.length > 1;

  /*
    ★ 색을 안 내는 제품이면 쉐이드 단추도 안 보여 줍니다 (2026-10-15).
      전에는 묻지만 않고 단추는 떠 있어서, 눌러도 되는지 헷갈렸습니다.
      FlowTemp 는 한 가지 색 PLA 로 뽑는 임시치아라 고를 색이 없습니다.
  */
  const showShade = !typeCode || requiresShade(prosthesisCatalog, typeCode, materialCode);

  /*
    ★★ FlowTemp(자동 출력 제품)가 하나라도 들면 주문유형은 모델리스로
      묶입니다 (2026-10-15). 스캔으로 설계해 치과에서 뽑는 제품이라 인상체가
      오가는 아날로그는 성립하지 않습니다. 지금 고른 종류도 셉니다 — 치아를
      찍기 전부터 막아야 '아날로그로 골라 놓고 FlowTemp 를 찍는' 순서가 안 생깁니다.
  */
  const autoOf = (code: string) => Boolean(prosthesisCatalog.find((t) => t.code === code)?.autoPipeline);
  /** 자동 출력 제품(FlowTemp) — 치과 목록에 있을 때만. 없으면 「함께」 스위치도 없습니다 */
  const autoProduct = prosthesisCatalog.find((t) => t.autoPipeline) ?? null;
  /** 지금 찍는 조건이 FlowTemp 의 짝이 될 수 있는가 (크라운 — 폰틱이어도 됩니다, 2026-10-19) */
  const brushPairsWithAuto = Boolean(autoProduct) && AUTO_PARTNER_TYPES.includes(typeCode);
  const lockedType = lockedOrderType([
    ...entries.map((e) => autoOf(e.typeCode)),
    autoOf(typeCode),
  ]);

  /** 지금 찍는 조건 — 'Zir-Cr · Vita classic A3 · 폰틱' */
  const brushLabel = [
    buildAbbr(prosthesisCatalog, typeCode, materialCode),
    formatShade(shade)
      ? `${SHADE_SYSTEMS.find((s) => s.code === shadeSystem)?.name ?? ''} ${formatShade(shade)}`
      : null,
    isPontic ? '폰틱' : null,
    withAuto && brushPairsWithAuto ? `${autoProduct?.name ?? 'FlowTemp'} 함께` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const shades: Record<number, ToothShade> = {};
  const implants: Record<number, ImplantSelection> = {};
  for (const e of entries) {
    shades[e.tooth] = e.shade;
    if (e.typeCode === 'implant') implants[e.tooth] = e.implant;
  }

  // ---------- 입력 순서 ----------
  /** 치아를 누르기 전에 채워져 있어야 하는 것 (명세서 §4.2) */
  function missingStep(): string | null {
    if (!typeCode) return '보철물 종류를 선택해 주세요';
    if (!materialCode) return '재료를 선택해 주세요';
    // ★ 색을 안 내는 제품이 있습니다 (커스텀 어버트먼트 등).
    //   제품탭에서 쉐이드를 꺼 두면 묻지 않습니다.
    const needsShade = requiresShade(prosthesisCatalog, typeCode, materialCode);
    if (needsShade && !isPontic && shade.cervical === null) return '쉐이드를 선택해 주세요';
    if (isImplant && !isPontic && !implantComplete(implantCatalog, implant)) {
      return '임플란트 모델을 선택해 주세요';
    }
    return null;
  }

  function changeType(next: string) {
    setTypeCode(next);
    setMaterialCode(getMaterials(prosthesisCatalog, next)[0]?.code ?? '');
    if (next !== 'implant') setImplant(EMPTY_SELECTION);
    if (!isBridgeable(prosthesisCatalog, next, getMaterials(prosthesisCatalog, next)[0]?.code ?? '')) setIsPontic(false);
    setHint('');
  }

  function handleToothClick(tooth: number) {
    setError('');

    const blocked = missingStep();
    if (blocked) {
      // ★ 쉐이드만 비었다면 막지 않고 창을 대신 띄웁니다.
      //   고르고 나면 지금 누른 치아에 그대로 찍힙니다.
      if (blocked.includes('쉐이드')) {
        setPendingTooth(tooth);
        setShadeOpen(true);
        setHint('');
        return;
      }

      setHint(blocked);
      if (blocked.includes('임플란트')) setModelDialog('pick');
      return;
    }

    setHint('');
    placeTooth(tooth, shadeSystem, shade);
  }

  /**
   * 치아 하나를 얹은 **새 목록**을 돌려줍니다 (상태를 안 건드립니다).
   *
   * ★ 따로 뺀 이유: 파일에서 읽은 치식을 여러 개 한꺼번에 넣을 때,
   *   상태를 바꾸는 함수를 줄줄이 부르면 마지막 하나만 남습니다
   *   (setEntries 가 같은 entries 를 보고 덮어씁니다).
   */
  function placedOn(list: Entry[], tooth: number, useSystem: string, useShade: ToothShade): Entry[] {
    const current: Placement[] = list
      .filter((e) => e.tooth === tooth)
      .map(({ typeCode: t, materialCode: m }) => ({ typeCode: t, materialCode: m, autoPipeline: autoOf(t) }));

    const result = addPlacement(current, { typeCode, materialCode, autoPipeline: autoOf(typeCode) });
    const kept = list.filter((e) => e.tooth !== tooth);

    const rebuilt: Entry[] = result.placements.map((p) => {
      const old = list.find(
        (e) => e.tooth === tooth && e.typeCode === p.typeCode && e.materialCode === p.materialCode,
      );
      if (old) return old;

      return {
        tooth,
        typeCode: p.typeCode,
        materialCode: p.materialCode,
        isPontic,
        shadeSystem: useSystem,
        shade: useShade,
        implant,
        hasGingival: false,
      };
    });

    return [...kept, ...rebuilt];
  }

  const pairingItems = (list: Entry[]) =>
    list.map((e) => ({
      tooth: e.tooth,
      typeCode: e.typeCode,
      isPontic: Boolean(e.isPontic),
      autoPipeline: autoOf(e.typeCode),
    }));

  /** 짝 크라운은 있는데 FlowTemp 가 없는 치아에 FlowTemp 를 얹은 새 목록 */
  function withCompanions(list: Entry[], onlyTooth?: number): Entry[] {
    if (!autoProduct) return list;
    const material = getMaterials(prosthesisCatalog, autoProduct.code)[0]?.code ?? '';
    const teeth = teethNeedingCompanion(pairingItems(list)).filter((t) => onlyTooth === undefined || t === onlyTooth);
    if (teeth.length === 0) return list;
    const added: Entry[] = teeth.map((tooth) => {
      const crown = list.find((e) => e.tooth === tooth && !autoOf(e.typeCode))!;
      return {
        tooth,
        typeCode: autoProduct.code,
        materialCode: material,
        // ★ 폰틱 크라운이면 FlowTemp 도 폰틱 — 임시 브릿지의 가운데 이 (2026-10-19)
        isPontic: Boolean(crown.isPontic),
        shadeSystem: crown.shadeSystem,
        shade: crown.shade,
        implant: EMPTY_SELECTION,
        hasGingival: false,
      };
    });
    return [...list, ...added];
  }

  /** 스위치를 켜면 지금 찍힌 크라운들에 FlowTemp 를 얹고, 끄면 FlowTemp 만 뺍니다 */
  function toggleWithAuto(on: boolean) {
    setWithAuto(on);
    setHint('');
    setEntries(on ? withCompanions(entries) : entries.filter((e) => !autoOf(e.typeCode)));
  }

  /** 치아 하나에 지금 조건대로 보철을 얹습니다 */
  function placeTooth(tooth: number, useSystem: string, useShade: ToothShade) {
    let next = placedOn(entries, tooth, useSystem, useShade);
    if (withAuto && brushPairsWithAuto) {
      // ★ 「FlowTemp 함께」 — 같이 올라간 만큼 같이 내려갑니다 (사용자 지적 2026-10-19).
      //   크라운을 찍으면 같은 치아에 FlowTemp 도 얹고, 다시 눌러 크라운이 빠지면
      //   FlowTemp 도 같이 뺍니다. 안 그러면 짝 없는 FlowTemp 가 혼자 남습니다.
      const stillPaired = next.some(
        (e) => e.tooth === tooth && !autoOf(e.typeCode) && AUTO_PARTNER_TYPES.includes(e.typeCode),
      );
      next = stillPaired
        ? withCompanions(next, tooth)
        : next.filter((e) => !(e.tooth === tooth && autoOf(e.typeCode)));
    }
    setEntries(next);

    /*
      ★ FlowTemp 만 찍힌 치아가 있으면 값이 붙는다는 것만 알려 줍니다 (과금 2안, 2026-10-21).
        막지 않습니다 — 임시치아만도 주문이 됩니다. 같은 치아 크라운을 함께 주문하면
        정산에서 0원이 됩니다. 값은 적지 않습니다(제품가가 바뀌면 화면 글이 거짓이 됩니다).
    */
    const unpaired = unpairedAutoTooth(
      next.map((e) => ({
        tooth: e.tooth,
        typeCode: e.typeCode,
        isPontic: Boolean(e.isPontic),
        autoPipeline: autoOf(e.typeCode),
      })),
    );
    if (unpaired !== null) {
      const name = prosthesisCatalog.find((t) => t.autoPipeline)?.name ?? '자동 출력 제품';
      setHint(`${unpaired}번 — ${name} 만 주문하면 임시치아 값이 붙습니다. 같은 치아의 크라운을 함께 주문하면 0원입니다`);
    }
  }

  /**
   * 파일을 고르거나 끌어다 놓았을 때 — dxd 면 안을 읽어 채웁니다.
   *
   * ★ 이미 적어 둔 이름은 **안 덮습니다**. 치과가 적은 것이 늘 우선입니다.
   * ★ 180MB 짜리를 통째로 읽지 않습니다 (lib/dxd-read 가 조각만 꺼냅니다).
   */
  async function handlePickFiles(files: File[]) {
    setPendingFiles(files);

    const dxd = files.find((f) => f.name.toLowerCase().endsWith('.dxd'));
    if (!dxd) {
      setFileCase(null);
      return;
    }

    const read = await readDxd(dxd);
    if (!read.patientName && read.teeth.length === 0) {
      setFileCase(null);
      return;
    }

    setFileCase(read);
    if (!patientText.trim() && read.patientName) setPatientText(read.patientName);
  }

  /**
   * 스캔 파일에 적힌 치식을 한꺼번에 넣습니다 (사용자 요청 2026-10-02).
   *
   * ★ 저절로 안 넣고 **누를 때** 넣습니다. 보철 종류·재료·쉐이드는 사람이
   *   고르는 것이라, 파일만 보고 넣으면 엉뚱한 제품이 찍힙니다.
   */
  function applyFileTeeth(teeth: number[]) {
    setError('');

    const blocked = missingStep();
    if (blocked) {
      setHint(blocked);
      if (blocked.includes('쉐이드')) setShadeOpen(true);
      else if (blocked.includes('임플란트')) setModelDialog('pick');
      return;
    }

    setHint('');
    setEntries(teeth.reduce((list, tooth) => placedOn(list, tooth, shadeSystem, shade), entries));
  }

  /** 쉐이드창에서 확인을 눌렀을 때 */
  function handleShadeApply(nextSystem: ShadeSystemCode, nextShade: ToothShade) {
    setShadeSystem(nextSystem);
    setShade(nextShade);
    setHint('');

    const tooth = pendingTooth;
    setPendingTooth(null);
    if (tooth === null) return;

    // 선택 해제하고 닫았다면 얹을 것이 없습니다
    if (nextShade.cervical === null && nextShade.incisal === null) {
      setHint('쉐이드를 골라야 치아에 넣을 수 있습니다');
      return;
    }

    // 임플란트인데 모델이 아직이면 다음 관문으로 넘깁니다
    if (isImplant && !isPontic && !implantComplete(implantCatalog, implant)) {
      setHint('임플란트 모델을 선택해 주세요');
      setModelDialog('pick');
      return;
    }

    placeTooth(tooth, nextSystem, nextShade);
  }

  /**
   * 우클릭 — 폰틱을 찍거나 지웁니다.
   *
   * ★ 세 번째 상태를 만들지 않습니다.
   *   빈 치아 → 폰틱 → (다시 우클릭) 빈 치아.
   *   폰틱을 일반 치아로 되돌리는 길은 두지 않았습니다 —
   *   그건 왼쪽 클릭이 하는 일이고, 우클릭까지 그러면 지울 방법이 없어집니다.
   */
  function handleTogglePontic(tooth: number) {
    setError('');

    const mine = entries.filter((e) => e.tooth === tooth);

    // 이미 폰틱이면 지웁니다
    if (mine.length > 0 && mine.some((e) => e.isPontic)) {
      setHint(`${tooth}번을 지웠습니다`);
      setEntries(entries.filter((e) => e.tooth !== tooth));
      return;
    }

    // 폰틱이 안 되는 제품은 우클릭을 막습니다 (제품탭에서 정합니다)
    if (!isBridgeable(prosthesisCatalog, typeCode, materialCode)) {
      setHint('이 제품은 폰틱이 될 수 없습니다');
      return;
    }

    // 이미 일반 보철이 있으면 폰틱으로 바꿉니다 (같은 치아의 FlowTemp 도 함께 폰틱이 됩니다)
    if (mine.length > 0) {
      setHint('');
      const flipped = entries.map((e) => (e.tooth === tooth ? { ...e, isPontic: true } : e));
      setEntries(withAuto && brushPairsWithAuto ? withCompanions(flipped, tooth) : flipped);
      return;
    }

    // 빈 치아라면 폰틱으로 새로 찍습니다.
    // ★ 폰틱은 쉐이드·임플란트 모델이 없어도 됩니다 — 색을 낼 치아가 아닙니다.
    if (!typeCode || !materialCode) {
      setHint('보철물 종류와 재료를 먼저 고르세요');
      return;
    }

    setHint('');
    const placed: Entry[] = [
      ...entries,
      {
        tooth,
        typeCode,
        materialCode,
        isPontic: true,
        shadeSystem,
        shade,
        implant,
        hasGingival: false,
      },
    ];
    // ★ 「FlowTemp 함께」 가 켜져 있으면 폰틱에도 FlowTemp 폰틱을 같이 (2026-10-19)
    setEntries(withAuto && brushPairsWithAuto ? withCompanions(placed, tooth) : placed);
  }

  /**
   * 휠클릭 — 치은포셀린을 붙였다 뗍니다.
   * 추가 과금 항목이고, 인레이에는 붙지 않습니다.
   */
  function handleToggleGingival(tooth: number) {
    setError('');

    const mine = entries.filter((e) => e.tooth === tooth);

    if (mine.length === 0) {
      setHint('보철을 먼저 찍은 뒤 치은포셀린을 붙일 수 있습니다');
      return;
    }

    if (!mine.every((e) => allowsGingival(prosthesisCatalog, e.typeCode, e.materialCode))) {
      setHint('이 제품에는 핑크 포셀린을 붙일 수 없습니다');
      return;
    }

    const next = !mine[0].hasGingival;
    setHint(
      next
        ? `${tooth}번에 치은포셀린을 붙였습니다 — 추가 과금됩니다`
        : `${tooth}번의 치은포셀린을 뗐습니다`,
    );

    setEntries(
      entries.map((e) => (e.tooth === tooth ? { ...e, hasGingival: next } : e)),
    );
  }

  function handleRemoveLine(line: SummaryLine) {
    setEntries((prev) =>
      prev.filter((e) => !(e.typeCode === line.typeCode && e.materialCode === line.materialCode)),
    );
  }

  function handleReset() {
    setEntries([]);
    setSeveredKeys([]);
    setError('');
    setHint('');
  }

  /**
   * ★ allowSameScan — 같은 스캔 창에서 「하나 더 등록」 을 눌렀을 때만 true.
   *   넣을지는 치과가 정합니다 (사용자 결정 2026-12-07 — "본인이 더 넣겠다면 넣게 해야지").
   */
  async function handleSubmit(allowSameScan = false) {
    // ★ 버튼을 잠가 두지 않습니다.
    //   눌러도 아무 일이 없으면 왜 안 되는지 알 수가 없습니다.
    //   누른 뒤에 무엇이 빈지 알려 주고, 그때부터 칸에도 표시를 답니다.
    if (missingFields.length > 0) {
      setShowProblems(true);
      setProblemsOpen(true);
      return;
    }

    setError('');
    setSaving(true);
    setProgress('');

    /** 주문 하나로 묶어 보낼 항목들 — 등록과 수정이 같은 모양을 씁니다 */
    const payload = {
      clinicOrgId: clinicOrgId ?? null,
      patientId: patient?.id ?? null,
      patientLabel: patientText.trim(),
      // ★ 묶인 종류가 이깁니다 — 아날로그로 골라 둔 뒤 FlowTemp 를 찍어도 모델리스로 갑니다
      orderType: (lockedType ?? orderType) as 'modelless' | 'analog',
      dueDate,
      notes,
      severedKeys,
      options,
      items: entries.map((e) => ({
        tooth: e.tooth,
        typeCode: e.typeCode,
        materialCode: e.materialCode,
        isPontic: Boolean(e.isPontic),
        shadeSystem: e.shadeSystem,
        shadeCervical: e.shade.cervical,
        shadeIncisal: e.shade.incisal,
        implantManufacturer: e.implant.manufacturerCode,
        implantType: e.implant.typeCode,
        implantSize: e.implant.sizeCode,
        implantScrew: e.implant.screwCode,
        implantOption: e.implant.option,
        hasGingival: e.hasGingival,
      })),
    };

    // ---------- 수정 ----------
    if (initial) {
      const result = await submitUpdateOrder({ ...payload, orderId: initial.orderId });

      if (!result.ok) {
        setSaving(false);
        setError(result.error);
        return;
      }

      /*
        ★★ **여기서 파일을 안 올리고 있었습니다** (사용자 지적 2026-08-21 —
          "디자인 단계에서 디자이너가 주문수정으로 추가 파일 업로드시
           업로드가 안 되는 현상").

          고른 파일을 들고만 있다가 그대로 주문상세로 나가 버렸습니다.
          아무 오류도 안 났습니다 — 그래서 더 나빴습니다. 올린 줄 알고
          나갔는데 파일이 없는 것이니까요.

          등록 때와 **같은 길**로 보냅니다. 주문은 이미 있으니 만들
          것은 없고, 올리기만 하면 됩니다.
      */
      const added = pendingFiles.length;
      const ok = await sendPendingFiles(initial.orderId);
      setSaving(false);
      if (!ok) return;

      /*
        ★ 알림은 껍데기가 들고 있습니다. 이 화면은 곧 주문상세로
          넘어가며 죽는데, 껍데기는 안 죽어서 넘어간 뒤에도 남습니다.
      */
      toast(added > 0 ? `주문을 수정하고 파일 ${added}개를 올렸습니다` : '주문을 수정했습니다');

      router.push(`${basePath}/${initial.orderId}`);
      router.refresh();
      return;
    }

    // ---------- 등록 ----------
    let orderId = createdOrderId;
    let orderNo = createdOrderNo;

    if (!orderId) {
      /*
        ★ 올릴 파일 수를 함께 보냅니다. 주문이 **업로드중**으로
          태어나, 파일이 다 자리를 잡아야 접수가 됩니다 (§3-3).
      */
      /*
        ★ 올라온 스캔도 파일 수에 셉니다 (2026-10-02). 안 세면 주문이 '스캔 대기' 로
          태어났다가 아무도 안 올려서 그 자리에 멈춥니다.
      */
      const result = await submitOrder({
        ...payload,
        plannedFileCount: pendingFiles.length + (incomingScan?.fileCount ?? 0),
        // ★ 같은 스캔으로 같은 것을 두 번 넣지 못하게 견줄 재료 (2026-12-07)
        incomingScanId: incomingScan?.id ?? null,
        plannedScanSizes: pendingFiles.map((f) => f.size),
        allowSameScan,
      });

      if (!result.ok) {
        setSaving(false);
        // ★ 중복은 창으로, 나머지는 전처럼 띠로
        if (result.sameScan) setSameScan(result.sameScan);
        else setError(result.error);
        return;
      }

      orderId = result.orderId;
      orderNo = result.orderNo;
      setCreatedOrderId(orderId);
      setCreatedOrderNo(orderNo);
    }

    // ★ 스캐너에서 올라온 스캔을 이 주문에 붙입니다 (옮기기만 — 다시 안 올립니다)
    if (incomingScan) {
      /*
        ★ 창을 올리기가 끝나기 전에 띄우므로, 여기서 아직 안 끝났을 수 있습니다.
          대개는 치식·쉐이드를 고르는 동안 끝나 기다릴 일이 없습니다. 안 끝났으면
          여기서 기다립니다 — 빈손으로 주문을 세우는 것보다 몇 초 기다리는 쪽이 낫습니다.
        ★ 3분이 넘으면 포기합니다. 올리미가 죽었을 수도 있는데, 그때는 주문만
          세우고 '주문서 대기' 에서 다시 붙이면 됩니다.
      */
      const until = Date.now() + 3 * 60_000;
      let ready = scanReady;

      while (!ready && Date.now() < until) {
        setProgress('스캔이 올라오는 중입니다…');
        await new Promise((r) => setTimeout(r, 1500));
        ready = (await getScanUploadState(incomingScan.id)) !== 'pending';
      }
      setProgress('');

      const attached = ready
        ? await submitAttachIncomingScan(orderId, incomingScan.id)
        : { ok: false as const, error: '스캔이 아직 다 올라오지 않았습니다' };

      if (!attached.ok) {
        setError(`주문은 등록되었습니다. 다만 스캔을 붙이지 못했습니다: ${attached.error ?? ''}`);
      }
    }

    if (!(await sendPendingFiles(orderId, '주문은 등록되었습니다'))) {
      setSaving(false);
      return;
    }

    setSaving(false);
    setDone({ orderId, orderNo });
  }

  /**
   * 고른 파일을 실제로 올립니다. 다 됐으면 true.
   *
   * ★ 등록과 수정이 **같은 함수**를 씁니다. 두 군데에 따로 적어 두면
   *   언젠가 한쪽만 고칩니다 — 실제로 수정 쪽에는 아예 없었습니다.
   */
  async function sendPendingFiles(orderId: string, done = '주문은 저장되었습니다'): Promise<boolean> {
    if (pendingFiles.length === 0) return true;

    const total = pendingFiles.length;

    // ★ 진행률은 오른쪽 위 알림이 맡습니다.
    //   스캔 데이터는 한 개가 수백 MB 라, 아무 표시가 없으면
    //   멈춘 줄 알고 창을 닫습니다 — 그러면 파일 없는 주문이 남습니다.
    const upload = await uploadOrderFiles(orderId, pendingFiles, (progress) =>
      setUpload({ phase: 'uploading', progress }),
    );

    setPendingFiles((prev) => prev.filter((f) => upload.failed.includes(f.name)));
    setProgress('');

    setUpload(
      upload.ok
        ? { phase: 'done', total }
        : { phase: 'failed', total, failed: upload.failed, failures: upload.failures },
    );

    if (!upload.ok) {
      setError(
        `${done}. 다만 파일 ${upload.failed.length}개를 올리지 못했습니다. 다시 시도를 눌러 주세요.`,
      );
      return false;
    }

    return true;
  }

  /** 안내창에서 항목을 누르면 그 자리로 데려갑니다 */
  function jumpTo(anchor: string) {
    setProblemsOpen(false);
    document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /**
   * 무엇이 비어 있는지.
   *
   * ★ 처음부터 띄우지 않습니다.
   *   아직 아무것도 안 한 사람에게 빨간 글씨부터 보이면 잔소리가 됩니다.
   *   주문완료를 한 번 누른 뒤부터 (showProblems) 보여 줍니다.
   */
  const missingFields: Array<{ label: string; anchor: string }> = [];

  // ★ 디자인센터 화면에서는 치과부터 고릅니다. 그래야 어느 치과의 주문인지 정해집니다
  if (clinics && !clinicOrgId) missingFields.push({ label: '치과', anchor: 'sec-patient' });
  if (!patientText.trim()) missingFields.push({ label: '환자 이름', anchor: 'sec-patient' });
  if (!dueDate) missingFields.push({ label: '요청시한', anchor: 'sec-patient' });
  if (entries.length === 0) {
    missingFields.push({ label: '제작보철 (치식 선택)', anchor: 'sec-prosthesis' });
  }

  // ★ 스캔 파일이 없으면 디자인센터가 열어 볼 것이 없습니다.
  //   이름·치식과 같은 자리의 필수 항목입니다.
  //   수정 모드에서는 이미 올라간 파일이 있으므로 묻지 않습니다.
  // ★ 구강스캐너에서 이미 올라온 스캔이 있으면 그것이 곧 스캔 파일입니다 (2026-10-02)
  if (!editing && pendingFiles.length === 0 && !incomingScan) {
    missingFields.push({ label: '스캔 파일', anchor: 'sec-files' });
  }

  /*
    ★ 쉐이드가 빈 치아. 치아를 얹을 때 막고 있지만 여기서도 셉니다.
      수정 모드로 들어온 옛 주문에는 빈 것이 있을 수 있고,
      그때 조용히 저장되면 기공소가 색을 모른 채 받습니다.
  */
  const shadeGaps = entries
    .filter(
      (e) =>
        !e.isPontic &&
        requiresShade(prosthesisCatalog, e.typeCode, e.materialCode) &&
        !e.shade.cervical,
    )
    .map((e) => e.tooth);

  if (shadeGaps.length > 0) {
    missingFields.push({
      label: `쉐이드 (${[...new Set(shadeGaps)].join(', ')}번)`,
      anchor: 'sec-prosthesis',
    });
  }

  // 임플란트인데 모델이 덜 채워진 치아
  const implantGaps = entries
    .filter(
      (e) =>
        e.typeCode === 'implant' &&
        !e.isPontic &&
        !implantComplete(implantCatalog, e.implant),
    )
    .map((e) => e.tooth);

  if (implantGaps.length > 0) {
    missingFields.push({
      label: `임플란트 모델 (${[...new Set(implantGaps)].join(', ')}번)`,
      anchor: 'sec-prosthesis',
    });
  }

  /** 주문완료를 눌러 본 뒤, 아직 비어 있는 칸에 표시를 답니다 */
  function problemAt(anchor: string): boolean {
    return showProblems && missingFields.some((f) => f.anchor === anchor);
  }

  /**
   * 지킬 것이 있는가.
   *
   * ★ 요청시한·주문유형은 처음부터 값이 들어 있어 세지 않습니다.
   *   손도 안 댄 폼에서 나가려는데 묻는 건 성가시기만 합니다.
   *   이미 저장된 뒤(done)에도 묻지 않습니다 — 잃을 것이 없습니다.
   */
  const dirty = editing
    // 수정 모드는 처음부터 값이 차 있습니다. 무엇이든 손댔으면 지킵니다
    ? patientText !== initial!.patientText ||
      notes !== initial!.notes ||
      dueDate !== initial!.dueDate ||
      orderType !== initial!.orderType ||
      entries.length !== initial!.entries.length ||
      pendingFiles.length > 0
    : !done &&
      (patientText.trim().length > 0 ||
        entries.length > 0 ||
        notes.trim().length > 0 ||
        pendingFiles.length > 0);

  return (
    <div className="mx-auto max-w-5xl space-y-3">
      <UploadToast state={upload} onClose={() => setUpload(null)} />

      <LeaveGuard
        dirty={dirty}
        onStartOver={editing ? undefined : onStartOver}
        title={
          editing ? '수정 중인 내용이 있습니다. 이동할까요?' : '작성 중인 주문이 있습니다. 이동할까요?'
        }
      />
      {/*
        ★ 스캐너 회사 쪽 주문에서 가져왔다는 표시 (2026-10-05).
          어디서 온 주문인지 안 보이면, 나중에 "이 값 누가 넣었냐" 를 아무도 모릅니다.
          치식은 저절로 안 넣고 **누를 때** 넣습니다 — 재료를 모르는 채로 찍으면
          값이 틀립니다.
      */}
      {fromOrder && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg border border-[#CFE3FB] bg-[#F2F7FE] px-4 py-3 text-[13.5px]">
          <b className="font-bold text-[#1279E8]">{fromOrder.source} 주문에서 가져왔습니다</b>
          <span className="rounded bg-white px-2 py-0.5 font-semibold tracking-wide text-[#4A5567]">
            {fromOrder.ref}
          </span>
          {fromOrder.patientName && <span className="text-[#1A2130]">{fromOrder.patientName}</span>}
          {fromDue && <span className="text-[#7C8595]">요청시한 {fromDue}</span>}

          {fromOrder.teeth.length > 0 && (
            <button
              type="button"
              onClick={() => applyFileTeeth(fromOrder.teeth)}
              className="ml-auto rounded-md bg-[#1279E8] px-3 py-1.5 text-[13px] font-bold text-white hover:bg-[#0F68C9]"
            >
              치식 {fromOrder.teeth.join(', ')} 넣기
            </button>
          )}
        </div>
      )}

      {/* ---------- ① 환자정보 ---------- */}
      <div id="sec-patient" className="scroll-mt-16">
        <OrderSection icon={SECTION_ICON.patient} title="환자정보">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="이름" problem={showProblems && !patientText.trim()}>
            <PatientPicker
              text={patientText}
              patient={patient}
              clinicOrgId={clinicOrgId}
              onChange={(text, matched) => {
                setPatientText(text);
                setPatient(matched);
              }}
            />
          </Field>

          <Field
            label="요청시한"
            hint={
              dueDatePolicy === 'free'
                ? '오늘부터 고를 수 있습니다 (일요일 제외)'
                : '일요일과 최소 납기 이전은 선택할 수 없습니다'
            }
          >
            <DueDatePicker
              value={dueDate}
              today={today}
              policy={dueDatePolicy}
              holidays={holidays}
              onChange={setDueDate}
            />
          </Field>

          <Field label="주문유형">
            {/*
              ★ 고를 것이 하나뿐이면 고르는 칸을 안 둡니다 (2026-10-15 — 아날로그
                준비 전). 펼쳐도 하나뿐인 select 는 '다른 게 있나' 하고 누르게 만듭니다.
                치과명 칸처럼 읽기 전용으로 보여 줍니다.
            */}
            {ORDER_TYPES.length === 1 ? (
              <div className="flex h-11 items-center rounded border border-[#E8EBF0] bg-[#F8F9FB] px-3 text-[14px] text-[#4A5567]">
                {ORDER_TYPE_LABEL[ORDER_TYPES[0]]}
              </div>
            ) : (
            <select
              value={lockedType ?? orderType}
              disabled={Boolean(lockedType)}
              title={lockedType ? '스캔으로 만드는 제품이라 모델리스로만 주문할 수 있습니다' : undefined}
              onChange={(e) => setOrderType(e.target.value)}
              className="h-11 w-full rounded border border-[#DDE2EA] px-3 text-[14px] outline-none focus:border-[#1279E8] disabled:bg-[#F8F9FB] disabled:text-[#4A5567]"
            >
              {ORDER_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ORDER_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
            )}
          </Field>

          <Field label="치과" problem={showProblems && Boolean(clinics) && !clinicOrgId}>
            {clinics ? (
              <ClinicSelect
                clinics={clinics}
                value={clinicOrgId ?? ''}
                dirty={dirty}
                problem={showProblems && !clinicOrgId}
              />
            ) : (
              <div className="flex h-11 items-center rounded border border-[#E8EBF0] bg-[#F8F9FB] px-3 text-[14px] text-[#4A5567]">
                {clinicName}
              </div>
            )}
          </Field>
        </div>
        </OrderSection>
      </div>

      {/* ---------- ② 보철선택 · 임플란트 · 치식선택 ---------- */}
      <section
        id="sec-prosthesis"
        className={
          'scroll-mt-16 rounded-lg border bg-white ' +
          (problemAt('sec-prosthesis') ? 'border-[#E9A9A6]' : 'border-[#E8EBF0]')
        }
      >
        <div className="flex items-start gap-4 px-5 pb-1.5 pt-4">
          <div className="flex shrink-0 items-center gap-[7px] pt-1.5">
            <span className="text-[#1279E8]" aria-hidden="true">
              {SECTION_ICON.prosthesis}
            </span>
            <h3 className="text-[14px] font-bold tracking-tight text-[#1A2130]">보철선택</h3>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-2.5">
              {prosthesisCatalog.map((t) => (
                <Chip
                  key={t.code}
                  on={typeCode === t.code}
                  color={colorOfType(prosthesisCatalog, t.code)}
                  onClick={() => changeType(t.code)}
                >
                  {t.name}
                </Chip>
              ))}
            </div>

            {showMaterials && (
            <div className="mt-2.5 flex flex-wrap gap-2.5">
              {materials.map((m) => (
                <Chip
                  key={m.code}
                  on={materialCode === m.code}
                  color={colorOfType(prosthesisCatalog, typeCode)}
                  onClick={() => {
                    setMaterialCode(m.code);
                    setHint('');
                  }}
                >
                  {m.name}
                </Chip>
              ))}
            </div>
            )}
          </div>

          {showShade && (
          <ShadeButton
            system={shadeSystem}
            shade={shade}
            open={shadeOpen}
            onOpenChange={(next) => {
              setShadeOpen(next);
              // 그냥 닫았다면 기다리던 치아를 놓아 줍니다
              if (!next) setPendingTooth(null);
            }}
            onChange={handleShadeApply}
          />
          )}
        </div>

        {/* 임플란트 모델 — 임플란트일 때만 */}
        {isImplant && (
          <div className="border-t border-[#F0F2F5] px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-[7px]">
                <span className="text-[#1279E8]" aria-hidden="true">
                  {SECTION_ICON.prosthesis}
                </span>
                <h3 className="text-[14px] font-bold tracking-tight text-[#1A2130]">
                  임플란트 모델
                </h3>
              </div>

              <ImplantModelLabel catalog={implantCatalog} selection={implant} />

              <button
                type="button"
                onClick={() => setModelDialog('pick')}
                className="ml-auto rounded border border-[#DDE2EA] px-3 py-1.5 text-[13.5px] font-semibold text-[#4A5567] hover:bg-[#F4F6F9]"
              >
                모델 선택
              </button>

              <button
                type="button"
                onClick={() => setModelDialog('favorite')}
                className="rounded border border-[#1B63E8] px-3 py-1.5 text-[13.5px] font-semibold text-[#1B63E8] hover:bg-[#EDF3FE]"
              >
                자주쓰는 모델등록
              </button>
            </div>

            {/* 자주 쓰는 모델 — 누르면 바로 채워집니다. 없을 때도 줄은 보입니다 (있다는 걸 알아야 씀) */}
            {implantFavorites.length === 0 && (
              <p className="mt-2 text-[12.5px] text-[#9AA3B2]">
                자주 쓰는 모델이 아직 없습니다. &lsquo;자주쓰는 모델등록&rsquo;으로 담아 두면 여기 단추로 나옵니다.
              </p>
            )}
            {implantFavorites.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {implantFavorites.map((fav) => {
                  const on =
                    implant.manufacturerCode === fav.makerCode &&
                    implant.typeCode === fav.typeCode &&
                    implant.sizeCode === fav.sizeCode &&
                    implant.screwCode === fav.screwCode;

                  return (
                    <span
                      key={fav.id}
                      className={
                        'inline-flex items-center rounded-full border transition-colors ' +
                        (on
                          ? 'border-[#1B63E8] bg-[#EDF3FE]'
                          : 'border-[#E8EBF0] bg-white hover:border-[#98A2B3]')
                      }
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setImplant({
                            manufacturerCode: fav.makerCode,
                            typeCode: fav.typeCode,
                            sizeCode: fav.sizeCode,
                            screwCode: fav.screwCode,
                            option: implant.option,
                          });
                          setHint('');
                        }}
                        className={
                          'inline-flex items-center gap-1.5 py-1.5 pl-3.5 pr-2 text-[13.5px] font-semibold ' +
                          (on ? 'text-[#1B63E8]' : 'text-[#4A5567]')
                        }
                      >
                        {fav.pushed && (
                          <span className="text-[10px] font-bold text-[#7C6BE8]">배포</span>
                        )}
                        {fav.label}
                      </button>

                      {/*
                        ★ ✕ 는 뺄 수 있는 사람에게만 (RLS 와 같은 규칙):
                          치과가 담은 것 → 치과가, 센터가 배포한 것 → 센터가. (2026-09-10 — 센터
                          화면에서 배포한 모델에 ✕ 가 없어 "지울 수 없냐" 는 질문이 나왔음)
                      */}
                      {(fav.pushed ? Boolean(clinics) : !clinics) && (
                        <button
                          type="button"
                          aria-label={`${fav.label} 삭제`}
                          title="이 모델을 즐겨찾기에서 뺍니다"
                          onClick={async () => {
                            const result = await submitRemoveImplantFavorite(fav.id);
                            if (!result.ok) setError(result.error);
                            else router.refresh();
                          }}
                          className="py-1.5 pl-1 pr-3 text-[13px] text-[#C4CBD6] hover:text-[#D8453F]"
                        >
                          ✕
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 치식선택 */}
        <div className="flex items-center justify-between gap-3 border-t border-[#F0F2F5] px-5 pb-1 pt-4">
          <div className="flex items-center gap-[7px]">
            <span className="text-[#1279E8]" aria-hidden="true">
              {SECTION_ICON.teeth}
            </span>
            <h3 className="text-[14px] font-bold tracking-tight text-[#1A2130]">치식선택</h3>
          </div>

          <div className="flex items-center gap-4">
            {/* ★ FlowTemp 를 보는 치과에만 스위치가 섭니다. 크라운이 아닌 조건이면 잠깁니다 */}
            {autoProduct ? (
              <Toggle
                on={withAuto}
                disabled={!brushPairsWithAuto && !withAuto}
                onChange={toggleWithAuto}
                label={`${autoProduct.name} 함께`}
              />
            ) : null}
            <Toggle
              on={isPontic}
              disabled={!isBridgeable(prosthesisCatalog, typeCode, materialCode)}
              onChange={setIsPontic}
              label="폰틱"
            />

            <button
              type="button"
              onClick={handleReset}
              disabled={entries.length === 0}
              className={
                'flex items-center gap-1 rounded px-2.5 py-1.5 text-[13.5px] ' +
                (entries.length > 0
                  ? 'font-semibold text-[#D8453F] hover:bg-[#FDE7E7]'
                  : 'cursor-not-allowed text-[#C4CBD6]')
              }
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 14 14"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 7a5 5 0 1 1-1.6-3.7" />
                <path d="M12.2 1.6v3h-3" />
              </svg>
              초기화
            </button>
          </div>
        </div>

        <div className="px-5 pb-5 pt-2">
          <ToothChart
            catalog={prosthesisCatalog}
            placements={entries}
            severedKeys={severedKeys}
            onToothClick={handleToothClick}
            onTogglePontic={handleTogglePontic}
            onToggleGingival={handleToggleGingival}
            onSeverLink={(key) =>
              setSeveredKeys((prev) =>
                prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
              )
            }
          />

          {/* 시안의 arch-hint — 지금 무엇을 찍고 있는지와 조작을 늘 보여 줍니다 */}
          <p className="mt-3.5 text-center text-[13px] text-[#98A2B3]">
            {hint ? (
              <span className="text-[#E09A1B]">{hint}</span>
            ) : (
              <>
                지금 찍는 조건{' '}
                <b className="font-bold text-[#1A2130]">{brushLabel}</b> — 적용할 치아를 계속
                눌러주세요{' '}
                <span className="text-[12.5px] text-[#B6BECC]">
                  (우클릭 = 폰틱 · 휠클릭 = 치은포셀린)
                </span>
              </>
            )}
          </p>

          <div className="mt-4">
            <ProsthesisSummary
              catalog={prosthesisCatalog}
              placements={entries}
              shades={shades}
              implants={implants}
              implantCatalog={implantCatalog}
              /*
                ★ 줄마다 ✕ 로 지웁니다 (사용자 요청 2026-10-15).
                  초기화는 치식도 위 단추가 맡아 여기엔 안 넘깁니다 — 둘이면 헷갈립니다.
              */
              onRemoveLine={handleRemoveLine}
            />
          </div>
        </div>
      </section>

      {/* ---------- ③ 제작옵션 · 기타 요청사항 ---------- */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ProductionOptionPanel
          groups={optionGroups}
          presets={optionPresets}
          value={options}
          onChange={setOptions}
        />

        <OrderSection icon={SECTION_ICON.notes} title="기타 요청사항">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={4}
            placeholder="기타 사항이나 주의사항에 대해서 기록해 주세요"
            className="w-full rounded border border-[#DDE2EA] px-3 py-2 text-[14px] outline-none focus:border-[#1279E8]"
          />
        </OrderSection>
      </div>

      {/* ---------- ④ 스캔/쉐이드 파일 ---------- */}
      <div id="sec-files" className="scroll-mt-16">
        <OrderSection icon={SECTION_ICON.file} title="스캔/쉐이드 파일">
          {/*
            ★ 구강스캐너에서 올라온 스캔 (2026-10-02). 등록하는 순간 이 주문에 붙습니다.
              이 표시가 없으면 "파일이 안 올라갔다" 고 읽힙니다 — 실제로 그렇게 보였습니다.
          */}
          {incomingScan && (
            <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-[#CFE3FB] bg-[#F2F7FE] px-3.5 py-2.5 text-[13.5px]">
              <b className="font-bold text-[#1279E8]">구강스캐너에서 올라온 스캔</b>
              <span className="text-[#1A2130]">{incomingScan.fileName}</span>
              {incomingScan.chartNo && <span className="text-[#7C8595]">차트 {incomingScan.chartNo}</span>}
              {incomingScan.fileCount > 1 && (
                <span className="text-[#7C8595]">외 {incomingScan.fileCount - 1}개</span>
              )}
              {incomingScan.teeth.length > 0 && (
                <button
                  type="button"
                  onClick={() => applyFileTeeth(incomingScan.teeth)}
                  className="rounded border border-[#CFE3FB] bg-white px-2 py-0.5 text-[12.5px] font-bold text-[#1279E8] hover:bg-[#E8F2FE]"
                >
                  치식 {incomingScan.teeth.join(', ')} 넣기
                </button>
              )}
              <span className="ml-auto text-[12.5px] text-[#4A5567]">
                {scanReady ? '등록하면 이 주문에 붙습니다' : '올라오는 중… 그동안 아래를 채우세요'}
              </span>
            </div>
          )}

          {/*
            ★ 손으로 올린 dxd 에서 읽은 것 (2026-10-02). 스캐너 PC 올리미가 없는
              치과도, 나중에 손으로 올리는 경우도 똑같이 채워져야 합니다.
              치식은 저절로 안 넣고 **누를 때** 넣습니다 — 보철 종류·재료·쉐이드는
              사람이 고르는 것이라, 파일만 보고 찍으면 엉뚱한 제품이 들어갑니다.
          */}
          {fileCase && !incomingScan && (
            <div className="mb-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-[#CFE3FB] bg-[#F2F7FE] px-3.5 py-2.5 text-[13.5px]">
              <b className="font-bold text-[#1279E8]">스캔 파일에서 읽음</b>
              {fileCase.patientName && <span className="text-[#1A2130]">{fileCase.patientName}</span>}
              {fileCase.chartNo && <span className="text-[#7C8595]">차트 {fileCase.chartNo}</span>}
              {fileCase.scannedAt && <span className="text-[12.5px] text-[#98A2B3]">{fileCase.scannedAt}</span>}

              {fileCase.teeth.length > 0 && (
                <button
                  type="button"
                  onClick={() => applyFileTeeth(fileCase.teeth)}
                  className="ml-auto rounded border border-[#CFE3FB] bg-white px-2 py-0.5 text-[12.5px] font-bold text-[#1279E8] hover:bg-[#E8F2FE]"
                >
                  치식 {fileCase.teeth.join(', ')} 넣기
                </button>
              )}
            </div>
          )}

          {fileCase && !incomingScan && fileCase.clinicNameInFile.length > 0 &&
            !sameClinicName(fileCase.clinicNameInFile, clinicName) && (
              <p className="mb-2.5 rounded-md bg-[#FEF6E7] px-3.5 py-2 text-[13px] text-[#9A6B10]">
                파일에 적힌 치과는 <b className="font-bold">{fileCase.clinicNameInFile}</b> 입니다. 우리
                치과명({clinicName})과 다릅니다 — 맞는 환자인지 확인해 주세요.
              </p>
            )}

          {/*
            ★ 파일에 적힌 치과가 우리 치과와 다를 때만 뜹니다 (사용자 결정 2026-10-02).
              막지는 않습니다 — '치과' / '치과의원' 처럼 꼬리만 다른 경우가 많아
              이름 비교는 느슨하게 합니다 (domain/device-link sameClinicName).
          */}
          {incomingScan && incomingScan.clinicNameInFile.length > 0 &&
            !sameClinicName(incomingScan.clinicNameInFile, clinicName) && (
              <p className="mb-2.5 rounded-md bg-[#FEF6E7] px-3.5 py-2 text-[13px] text-[#9A6B10]">
                파일에 적힌 치과는 <b className="font-bold">{incomingScan.clinicNameInFile}</b> 입니다. 우리
                치과명({clinicName})과 다릅니다 — 맞는 환자인지 확인해 주세요.
              </p>
            )}

          <ScanDropZone
            files={pendingFiles}
            onChange={handlePickFiles}
            disabled={saving}
            existing={initial?.files ?? []}
          />
          {showProblems && pendingFiles.length === 0 && !editing && !incomingScan && (
            <p className="mt-2 text-[13px] text-[#D8453F]">
              스캔 파일이 있어야 주문을 넣을 수 있습니다.
            </p>
          )}
        </OrderSection>
      </div>

      {progress && (
        <p className="rounded border border-blue-200 bg-blue-50 px-4 py-3 text-[14px] text-blue-700">
          {progress}
        </p>
      )}

      {/*
        ★ 저장이 안 됐다는 것을 **놓칠 수 없게** 합니다 (사용자 지적 2026-11-13 —
          "화면이 멈춘 줄 알았어"). 전에는 옅은 분홍 띠에 이유 한 줄만 있어서
          눌렀는데 아무 일도 없는 것처럼 보였습니다. 무슨 일이 났는지를 먼저 굵게 말하고,
          띠가 화면 가운데로 오게 합니다 (아래 useEffect).
      */}
      {error && (
        <div
          id="order-form-error"
          role="alert"
          className="rounded-lg border-2 border-[#D8453F] bg-red-50 px-4 py-3.5"
        >
          {/* ★ '저장 안 됨' 이라고 못 박지 않습니다 — 주문은 됐고 파일만 못 올린 경우도 이 띠로 옵니다 */}
          <p className="text-[15px] font-bold text-[#B42318]">확인이 필요합니다</p>
          <p className="mt-1 text-[14px] text-red-700">{error}</p>
        </div>
      )}

      {/* 빠진 항목 알림 — 주문완료를 눌렀을 때만 */}
      {problemsOpen && missingFields.length > 0 && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6">
          <div className="w-full max-w-[420px] rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-[16px] font-bold tracking-tight text-[#1A2130]">
              아직 채우지 못한 항목이 있습니다
            </h3>
            <p className="mt-1.5 text-[14px] text-[#98A2B3]">
              누르면 해당 칸으로 이동합니다.
            </p>

            <ul className="mt-4 space-y-2">
              {missingFields.map((field) => (
                <li key={field.label}>
                  <button
                    type="button"
                    onClick={() => jumpTo(field.anchor)}
                    className="flex w-full items-center gap-2.5 rounded-md border border-[#F0D3D2] bg-[#FDF4F4] px-3.5 py-2.5 text-left text-[13.5px] font-semibold text-[#1A2130] hover:border-[#D8453F]"
                  >
                    <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[#D8453F] text-[11px] font-bold text-white">
                      !
                    </span>
                    {field.label}
                    <span className="ml-auto text-[#C4CBD6]">›</span>
                  </button>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => setProblemsOpen(false)}
              className="mt-5 h-11 w-full rounded-md bg-[#1279E8] text-[14px] font-bold text-white hover:bg-[#0F68C9]"
            >
              확인
            </button>
          </div>
        </div>
      )}

      {/*
        ★ 같은 스캔으로 이미 접수한 주문 (2026-12-07).
          글을 줄였습니다 — 한눈에 '이미 들어갔다' 만 읽히면 됩니다.
          ★ 넣을지는 치과가 정합니다 — 「하나 더 등록」 이 그대로 넣고, 그 주문은 정산에 한 건으로 셉니다.
      */}
      {sameScan && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6">
          <div role="alertdialog" aria-labelledby="same-scan-title" className="w-full max-w-[400px] rounded-xl bg-white p-7 text-center shadow-xl">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[#FDF0E3] text-[26px] font-bold text-[#D9730D]">
              !
            </span>
            <h3 id="same-scan-title" className="mt-4 text-[18px] font-bold tracking-tight text-[#1A2130]">
              이미 접수된 주문입니다
            </h3>
            <p className="mt-2 text-[14.5px] leading-relaxed text-[#4B5565]">
              같은 스캔으로
              {sameScan.teeth.length > 0 && <b className="font-bold text-[#1A2130]"> {sameScan.teeth.join(', ')}번</b>}
              을 이미 접수했습니다.
              <br />
              <b className="font-bold text-[#1A2130]">하나 더 등록할까요?</b>
            </p>
            <p className="mt-3 rounded-md bg-[#F4F6F9] px-3 py-2 text-[14px] font-bold tabular-nums text-[#1A2130]">
              {sameScan.orderNo}
            </p>

            {/* ★ 단추는 둘 — 물음에 '아니요 / 등록' 으로 답합니다 (사용자 요청 2026-12-07, 셋은 많았음) */}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setSameScan(null)}
                className="h-11 flex-1 rounded-md bg-[#1279E8] text-[14px] font-bold text-white hover:bg-[#0F68C9]"
              >
                아니요
              </button>
              <button
                type="button"
                onClick={() => {
                  setSameScan(null);
                  void handleSubmit(true);
                }}
                className="h-11 flex-1 rounded-md border border-[#D5DAE1] bg-white text-[14px] font-bold text-[#1A2130] hover:bg-[#F4F6F9]"
              >
                하나 더 등록
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 등록 완료 — 주문번호는 치과가 받아 적는 값이라 크게 보여 줍니다 */}
      {done && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6">
          <div className="w-full max-w-[400px] rounded-xl bg-white p-7 text-center shadow-xl">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[#E6F4EE]">
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#12855B"
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M4 12.5 9.5 18 20 6.5" />
              </svg>
            </span>

            <h3 className="mt-4 text-[17px] font-bold tracking-tight text-[#1A2130]">
              주문이 등록되었습니다
            </h3>

            {/*
              ★ 주문번호를 화면에 찍지 않습니다.
                치과가 쓰는 것은 환자 이름이지 번호가 아닙니다. 안 쓰는 번호를
                크게 띄우면 외워야 할 것처럼 보입니다. (주문상세도 같은 규칙입니다)
                필요할 때 찾을 수 있게 title 로만 남깁니다.
            */}
            <p className="mt-3 rounded-md bg-[#F4F6F9] py-2.5 text-[14px] font-semibold tracking-tight text-[#4A5567]">
              {patientText.trim() || '환자'} · {entries.length}개 보철
            </p>

            <p className="mt-2.5 text-[13.5px] text-[#98A2B3]" title={done.orderNo}>
              디자인센터에 접수 알림이 갔습니다.
            </p>

            <div className="mt-6 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  // 같은 주소로 push 하면 이 컴포넌트가 살아남아 지난 값이 남습니다
                  setDone(null);
                  onStartOver();
                  router.refresh();
                }}
                className="h-11 flex-1 rounded-md border border-[#DDE2EA] text-[13.5px] font-semibold text-[#4A5567] hover:bg-[#F4F6F9]"
              >
                새 주문 등록
              </button>

              <button
                type="button"
                onClick={() => router.push(`${basePath}/${done.orderId}`)}
                className="h-11 flex-1 rounded-md bg-[#1279E8] text-[13.5px] font-bold text-white hover:bg-[#0F68C9]"
              >
                주문서 보기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 임플란트 모델 팝업 */}
      {modelDialog && (
        <ImplantModelDialog
          catalog={implantCatalog}
          favorites={implantFavorites}
          canRemove={(fav) => (fav.pushed ? Boolean(clinics) : !clinics)}
          onRemoveFavorite={async (fav) => {
            const result = await submitRemoveImplantFavorite(fav.id);
            if (!result.ok) setError(result.error);
            else router.refresh();
          }}
          value={implant}
          title={modelDialog === 'favorite' ? '자주쓰는 모델 등록' : '임플란트 모델 등록'}
          confirmLabel={modelDialog === 'favorite' ? '등록' : '적용'}
          onClose={() => setModelDialog(null)}
          onConfirm={async (next) => {
            setImplant(next);
            setHint('');

            // 즐겨찾기로 등록하면 목록에 남아 다음부터 한 번에 고릅니다
            if (modelDialog === 'favorite' && next.manufacturerCode && next.typeCode) {
              // ★ 센터가 치과 대신 등록할 때는 **그 치과 것**으로 담습니다 (2026-09-10 고침 —
              //   치과 id 를 안 넘겨 저장이 안 됐고, 그래서 자주 쓰는 모델이 한 번도 안 보였음)
              const result = await submitAddImplantFavorite(
                {
                  makerCode: next.manufacturerCode,
                  typeCode: next.typeCode,
                  sizeCode: next.sizeCode,
                  screwCode: next.screwCode,
                },
                clinicOrgId,
              );

              if (!result.ok) setError(result.error);
              else router.refresh();
            }
          }}
        />
      )}

      {/* ---------- ⑤ 주문완료 ---------- */}
      {/* 한 번 눌러 본 뒤에만, 그것도 한 줄로 조용히 남겨 둡니다 */}
      {showProblems && missingFields.length > 0 && (
        <p className="text-[13.5px] text-[#D8453F]">
          아직 {missingFields.length}가지가 비어 있습니다 —{' '}
          <button
            type="button"
            onClick={() => setProblemsOpen(true)}
            className="font-bold underline underline-offset-2"
          >
            어떤 항목인지 보기
          </button>
        </p>
      )}

      <div className="flex gap-2 pb-10">
        <button
          type="button"
          onClick={() =>
            router.push(editing ? `${basePath}/${initial!.orderId}` : basePath)
          }
          className="h-12 rounded border border-[#DDE2EA] px-6 text-[14px] text-[#4A5567] hover:bg-[#F4F6F9]"
        >
          취소
        </button>

        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={saving}
          className="h-12 flex-1 rounded bg-[#1279E8] text-[15px] font-bold text-white hover:bg-[#0F68C9] disabled:cursor-not-allowed disabled:bg-[#D5DAE2] disabled:text-[#8E98A8]"
        >
          {saving
            ? '처리 중…'
            : editing
              ? '수정 완료'
              : createdOrderId
                ? '파일 다시 시도'
                : '주문완료'}
        </button>
      </div>
    </div>
  );
}

// ---------- 조각들 ----------

function Field({
  label,
  hint,
  problem,
  children,
}: {
  label: string;
  hint?: string;
  /** 주문완료를 눌렀는데 아직 비어 있는 칸 */
  problem?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1.5 flex items-center gap-1 text-[14px] font-bold text-[#1A2130]">
        {label}
        {problem && <span className="text-[#D8453F]">*</span>}
        {hint && (
          <span
            title={hint}
            className="grid h-[15px] w-[15px] cursor-help place-items-center rounded-full border border-[#C4CBD6] text-[9px] font-bold text-[#98A2B3]"
          >
            i
          </span>
        )}
      </label>
      {children}
      {problem && <p className="mt-1 text-[12.5px] text-[#D8453F]">비어 있습니다</p>}
    </div>
  );
}

/**
 * 보철 칩. (시안 .proto)
 * 종류마다 고유한 색이 있고, 고른 것에는 체크가 붙습니다.
 */
/**
 * 고른 임플란트 모델 표시.
 *
 * ★ 제조사·타입·사이즈·스크류를 네 칸으로 갈라 놓지 않습니다.
 *   고르고 나면 하나의 모델 이름으로 읽습니다 — 'Osstem TS Regular Hex'.
 *   칸을 나누면 어디가 어디인지 따지게 되는데, 그건 고를 때 할 일이지
 *   고른 뒤에 할 일이 아닙니다.
 */
function ImplantModelLabel({
  catalog,
  selection,
}: {
  catalog: ImplantCatalog;
  selection: ImplantSelection;
}) {
  const label = formatSelection(catalog, selection);

  if (!label) {
    return (
      <span className="text-[14px] font-semibold text-[#D8453F]">모델을 선택해 주세요</span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <b className="text-[13.5px] font-bold tracking-tight text-[#1A2130]">{label}</b>
      {!implantComplete(catalog, selection) && (
        <span className="text-[13px] font-semibold text-[#E09A1B]">· 미완성</span>
      )}
    </span>
  );
}

function Chip({
  on,
  color,
  onClick,
  children,
}: {
  on: boolean;
  color: { line: string; soft: string };
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-[13.5px] font-semibold tracking-[-0.02em] transition-colors"
      style={{
        border: `1.5px solid ${color.line}`,
        color: color.line,
        background: on ? color.soft : '#FFFFFF',
        boxShadow: on ? `inset 0 0 0 1px ${color.line}` : undefined,
      }}
    >
      {on && <span className="text-[11px]">✓</span>}
      {children}
    </button>
  );
}

function Toggle({
  on,
  disabled,
  onChange,
  label,
}: {
  on: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <label
      className={
        'flex items-center gap-2 text-[13.5px] font-semibold ' +
        (disabled ? 'cursor-not-allowed text-[#C4CBD6]' : 'cursor-pointer text-[#4A5567]')
      }
      title={disabled ? '이 제품은 폰틱이 될 수 없습니다' : undefined}
    >
      <input
        type="checkbox"
        checked={on}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only"
      />
      <span
        className={
          'relative h-[18px] w-8 rounded-full transition-colors ' +
          (disabled ? 'bg-[#EEF1F5]' : on ? 'bg-[#E09A1B]' : 'bg-[#D5DAE2]')
        }
      >
        <span
          className={
            'absolute top-0.5 h-[14px] w-[14px] rounded-full bg-white transition-all ' +
            (on ? 'left-4' : 'left-0.5')
          }
        />
      </span>
      {label}
    </label>
  );
}
