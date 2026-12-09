import { requireSector } from "@/server/policies/session";
import SectorShell from "@/components/layout/SectorShell";
import { canSeeMoney, type MemberRole } from "@/server/domain/member";
import NotificationBell from "@/components/layout/NotificationBell";
import {
  listNotifications,
  countUnreadNotifications,
} from "@/server/repositories/notification";
import { countPendingSignups } from "@/server/repositories/signup";
import { countNewContacts } from "@/server/repositories/contact";
import { countPickupsToBook } from "@/server/repositories/pickup";

export default async function DesignLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSector("design_center");
  const isManager = canSeeMoney(s.role as MemberRole | null);

  const [notifications, unreadCount, pendingSignups, newContacts, pickupsToBook] = await Promise.all([
    listNotifications(),
    countUnreadNotifications(),
    /*
      ★ 기다리는 가입 신청을 사이드바에 띄웁니다.
        승인 화면에 들어가야만 보이면, 아무도 안 들어가는 날에는
        그 치과가 하루 종일 아무것도 못 합니다.
        메뉴 자체가 관리자에게만 보이므로 셀 일도 관리자일 때뿐입니다.
    */
    isManager ? countPendingSignups() : Promise.resolve(0),
    isManager ? countNewContacts() : Promise.resolve(0),
    /*
      ★ 아직 배송 업체를 안 부른 수거 (사용자 2026-12-09 — "주문목록은 상시 많을 것 같고,
        수거 같은 특수한 것은 보이는 게 좋을 것 같은데").
        숫자를 붙이는 기준은 **내가 손을 써야 끝나는 일**입니다 — 승인·문의·수거.
        주문목록처럼 늘 차 있는 곳에 붙이면 숫자가 배경이 되어 아무도 안 봅니다.
    */
    isManager ? countPickupsToBook() : Promise.resolve(0),
  ]);

  return (
    <SectorShell sector="design_center" isManager={isManager} orgName={s.orgName ?? ""} userName={s.userName}
      navCounts={{ "/design/signups": pendingSignups, "/design/contacts": newContacts, "/design/pickups": pickupsToBook }}
      bell={<NotificationBell notifications={notifications} unreadCount={unreadCount} pushKey={process.env.VAPID_PUBLIC_KEY ?? null} />}
    >
      {children}
    </SectorShell>
  );
}
