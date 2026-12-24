import { redirect } from 'next/navigation';

// The dashboard comes here later. Until then the venues are the home of an owner
export default function OwnerPage() {
  redirect('/owner/venues');
}
