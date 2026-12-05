import { UsersThreeIcon } from "@phosphor-icons/react";
import { EmptyState, PageHeader } from "../components/Page";
import { RoomScreen } from "../components/Rooms";
import { useT } from "../i18n";
import { useRoomView, useRooms } from "../stores/rooms";

/** The room's own page; out of a room, a way to the dialog that opens or joins one. */
export default function Room() {
  const room = useRoomView();
  const t = useT();
  return (
    <div className="flex flex-col gap-4 pb-6">
      <PageHeader title={t.rooms.title} mobileOnly />
      {room && room.role !== "asking" ? (
        <RoomScreen room={room} />
      ) : (
        <EmptyState
          icon={<UsersThreeIcon size={28} />}
          title={t.rooms.title}
          body={t.rooms.note}
          action={
            <button
              type="button"
              onClick={() => useRooms.getState().setOpen(true)}
              className="flex h-10 items-center rounded-full bg-accent px-5 text-sm font-medium text-accent-ink"
            >
              {t.rooms.openTitle}
            </button>
          }
        />
      )}
    </div>
  );
}
