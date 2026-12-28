import { GalleryPage } from "@/components/experience-pages";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Explore the Motel | Sunrise Motel Lilongwe",
  description: "Take a look inside the rooms, meals, garden and evenings at Sunrise Motel in Area 5, Lilongwe.",
};

export default function GalleryRoute() {
  return <GalleryPage />;
}
