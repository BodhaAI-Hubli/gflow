import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import AdminDashboardClient from "./AdminDashboardClient";

function AdminLoadingFallback() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4">
      <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
      <p className="mt-3 text-sm font-medium text-slate-600">
        Loading counter dashboard...
      </p>
    </div>
  );
}

export default function AdminQueuePage() {
  return (
    <Suspense fallback={<AdminLoadingFallback />}>
      <AdminDashboardClient />
    </Suspense>
  );
}
