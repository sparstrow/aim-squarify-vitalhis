import { useId } from 'react';
import { PROGRAM_NAME_MAX, type NamedOption, type ProgramDetail, type ProgramOptions } from '@vitalhis/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { hasAnyBookedRow, hasAnyBookedStaff, type DraftDetails } from './draft';
import { PROGRAMS_HELP } from './help';
import { LOCKED_BOOKED_DETAILS_REASON, LockedHint } from './locked-hint';
import { OptionalCombobox, ProgramLocationSelect, ProgramRoomSelect } from './pickers';

export function DetailsCard({
  detail,
  details,
  options,
  tags,
  tagsLoading,
  tagsUnavailable,
  onChange,
}: {
  detail: ProgramDetail;
  details: DraftDetails;
  options: ProgramOptions;
  tags: readonly NamedOption[];
  tagsLoading: boolean;
  tagsUnavailable: boolean;
  onChange: (patch: Partial<DraftDetails>) => void;
}) {
  const ids = useId();
  const lockCampFields = hasAnyBookedStaff(detail);
  const lockPlaceFields = hasAnyBookedRow(detail);

  return (
    <Card>
      <CardHeader className="max-md:px-4">
        <CardTitle>
          <HelpTarget help={PROGRAMS_HELP.details}>Details</HelpTarget>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 max-md:px-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${ids}-name`}>
              Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${ids}-name`}
              value={details.name}
              maxLength={PROGRAM_NAME_MAX}
              onChange={(e) => onChange({ name: e.target.value })}
              aria-invalid={details.name.trim().length === 0}
              required
            />
            {details.name.trim().length === 0 && <p className="text-xs text-destructive">Enter a program name.</p>}
          </div>

          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${ids}-project`}>
              <HelpTarget help={PROGRAMS_HELP.project}>Clockify project</HelpTarget>
            </Label>
            <LockedHint locked={lockCampFields} reason={LOCKED_BOOKED_DETAILS_REASON} className="w-full">
              <div className="w-full">
                <OptionalCombobox
                  id={`${ids}-project`}
                  value={details.clientId}
                  fallbackName={detail.project?.clientId === details.clientId ? detail.project.name : null}
                  options={options.projects}
                  placeholder="Not set"
                  searchPlaceholder="Search projects…"
                  disabled={lockCampFields}
                  onChange={(clientId) => onChange({ clientId })}
                />
              </div>
            </LockedHint>
            <p className="text-xs text-muted-foreground">The shared project the therapists&apos; hours go on.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${ids}-service`}>
              <HelpTarget help={PROGRAMS_HELP.service}>Service</HelpTarget>
            </Label>
            <LockedHint locked={lockCampFields} reason={LOCKED_BOOKED_DETAILS_REASON} className="w-full">
              <div className="w-full">
                <OptionalCombobox
                  id={`${ids}-service`}
                  value={details.serviceId}
                  fallbackName={detail.service?.id === details.serviceId ? detail.service.name : null}
                  options={options.services}
                  placeholder="Not set"
                  searchPlaceholder="Search services…"
                  disabled={lockCampFields}
                  onChange={(serviceId) => onChange({ serviceId })}
                />
              </div>
            </LockedHint>
          </div>

          <div className="min-w-0 space-y-1.5">
            <Label htmlFor={`${ids}-tag`}>
              <HelpTarget help={PROGRAMS_HELP.tag}>Tag</HelpTarget>
            </Label>
            {tagsLoading ? (
              <Skeleton className="h-9 w-full" />
            ) : (
              <LockedHint locked={lockCampFields} reason={LOCKED_BOOKED_DETAILS_REASON} className="w-full">
                <div className="w-full">
                  <OptionalCombobox
                    id={`${ids}-tag`}
                    value={details.tagId}
                    fallbackName={details.tagName}
                    options={tags}
                    placeholder={tagsUnavailable && !details.tagId ? 'Unavailable' : 'Not set'}
                    searchPlaceholder="Search tags…"
                    disabled={lockCampFields || (tagsUnavailable && !details.tagId)}
                    onChange={(tagId, tagName) => onChange({ tagId, tagName })}
                  />
                </div>
              </LockedHint>
            )}
          </div>

          {/* A weekly group's place changes with its pattern: Change group. */}
          {!detail.weekly && (
            <>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-location`}>
                  <HelpTarget help={PROGRAMS_HELP.location}>Location</HelpTarget>
                </Label>
                <LockedHint locked={lockPlaceFields} reason={LOCKED_BOOKED_DETAILS_REASON} className="w-full">
                  <div className="w-full">
                    <ProgramLocationSelect
                      id={`${ids}-location`}
                      value={details.location}
                      locations={options.locations}
                      disabled={lockPlaceFields}
                      onChange={(location) => onChange({ location, room: null })}
                    />
                  </div>
                </LockedHint>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-room`}>
                  <HelpTarget help={PROGRAMS_HELP.room}>Room</HelpTarget>
                </Label>
                <LockedHint locked={lockPlaceFields} reason={LOCKED_BOOKED_DETAILS_REASON} className="w-full">
                  <div className="w-full">
                    <ProgramRoomSelect
                      id={`${ids}-room`}
                      locationValue={details.location}
                      value={details.room}
                      locations={options.locations}
                      disabled={lockPlaceFields}
                      onChange={(room) => onChange({ room })}
                    />
                  </div>
                </LockedHint>
              </div>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
