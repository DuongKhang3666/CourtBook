import { Suspense } from 'react';
import { getDistricts, load } from '@/lib/venues/server-api';
import { DistrictSelect } from './district-select';

type Props = { id: string; selected?: string };

async function LoadedDistricts({ id, selected }: Props) {
  // Without the list the form still works, so a failure needs no message of its own
  const { data } = await load(getDistricts());
  return <DistrictSelect id={id} selected={selected} districts={data?.items ?? []} />;
}

/** Only the select waits for the API, the rest of the search form is usable at once. */
export function DistrictField(props: Props) {
  return (
    <Suspense fallback={<DistrictSelect {...props} districts={[]} />}>
      <LoadedDistricts {...props} />
    </Suspense>
  );
}
