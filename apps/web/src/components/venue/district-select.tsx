import { Select } from '@/components/ui/select';

export function DistrictSelect({
  id,
  districts,
  selected = '',
}: {
  id: string;
  districts: string[];
  selected?: string;
}) {
  // The district in the URL stays selectable while the list is loading or after it failed
  const options = selected && !districts.includes(selected) ? [selected, ...districts] : districts;
  return (
    <Select id={id} name="district" defaultValue={selected}>
      <option value="">Tất cả khu vực</option>
      {options.map((district) => (
        <option key={district} value={district}>
          {district}
        </option>
      ))}
    </Select>
  );
}
